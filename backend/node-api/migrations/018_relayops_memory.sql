BEGIN;

CREATE TABLE public.organization_knowledge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  created_by uuid DEFAULT auth.uid() REFERENCES public.users ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('document', 'announcement')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 20000),
  visibility text NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'managers')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_knowledge_by_workspace ON public.organization_knowledge (organization_id, created_at DESC);
ALTER TABLE public.organization_knowledge ENABLE ROW LEVEL SECURITY;
CREATE POLICY knowledge_read ON public.organization_knowledge FOR SELECT TO authenticated USING (
  public.workspace_role(organization_id) IS NOT NULL
  AND (visibility = 'team' OR public.workspace_can_manage(organization_id))
);
CREATE POLICY knowledge_add ON public.organization_knowledge FOR INSERT TO authenticated WITH CHECK (
  created_by = auth.uid() AND public.workspace_can_manage(organization_id)
);
GRANT SELECT, INSERT ON public.organization_knowledge TO authenticated;

CREATE FUNCTION public.relayops_search_memory(workspace uuid, query text DEFAULT '', result_limit integer DEFAULT 25)
RETURNS TABLE(kind text, source_id uuid, title text, excerpt text, occurred_at timestamptz, status text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH matches AS (
    SELECT k.kind, k.id, k.title, k.body, k.created_at, ''::text AS status
    FROM public.organization_knowledge k WHERE k.organization_id = workspace
    UNION ALL
    SELECT 'meeting', m.id, m.title, concat_ws(E'\n', m.analysis->>'overview', m.description, m.agenda), m.starts_at, m.status
    FROM public.organization_meetings m WHERE m.organization_id = workspace
    UNION ALL
    SELECT 'decision', m.id, m.title, decision->>'text', m.starts_at, m.status
    FROM public.organization_meetings m
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.analysis->'decisions') = 'array'
      THEN m.analysis->'decisions' ELSE '[]'::jsonb END) AS decision
    WHERE m.organization_id = workspace AND decision->>'text' IS NOT NULL
    UNION ALL
    SELECT CASE WHEN t.organization_meeting_id IS NULL THEN 'task' ELSE 'commitment' END,
      t.id, t.title::text, coalesce(t.description, ''), t.created_at, t.organization_stage
    FROM public.tasks t WHERE t.organization_id = workspace
    UNION ALL
    SELECT 'project', p.id, p.name, p.description, p.created_at, p.status
    FROM public.organization_projects p WHERE p.organization_id = workspace
  ), ranked AS (
    SELECT matches.*,
      ts_rank(to_tsvector('simple', concat_ws(' ', title, body)), websearch_to_tsquery('simple', left(query, 180))) AS rank
    FROM matches
    WHERE public.workspace_role(workspace) IS NOT NULL AND (
      btrim(coalesce(query, '')) = '' OR
      to_tsvector('simple', concat_ws(' ', title, body)) @@ websearch_to_tsquery('simple', left(query, 180)) OR
      strpos(lower(concat_ws(' ', title, body)), lower(left(query, 180))) > 0
    )
  )
  SELECT ranked.kind, ranked.id, ranked.title, left(ranked.body, 1200), ranked.created_at, ranked.status
  FROM ranked ORDER BY ranked.rank DESC NULLS LAST, ranked.created_at DESC, ranked.id
  LIMIT greatest(1, least(coalesce(result_limit, 25), 50));
$$;

REVOKE ALL ON FUNCTION public.relayops_search_memory(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relayops_search_memory(uuid, text, integer) TO authenticated;

CREATE TABLE public.organization_agent_creates (
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  mutation_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('project', 'meeting')),
  receipt jsonb NOT NULL,
  PRIMARY KEY (organization_id, mutation_id)
);
ALTER TABLE public.organization_agent_creates ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.relayops_create_once(workspace uuid, mutation uuid, kind text, input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved jsonb;
DECLARE previous public.organization_agent_creates;
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = workspace FOR UPDATE;
  IF NOT public.workspace_can_manage(workspace) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO previous FROM public.organization_agent_creates WHERE organization_id = workspace AND mutation_id = mutation;
  IF FOUND THEN
    IF previous.actor_id IS DISTINCT FROM auth.uid() OR previous.kind IS DISTINCT FROM kind THEN RAISE insufficient_privilege; END IF;
    RETURN previous.receipt;
  END IF;
  IF kind = 'project' THEN
    saved := to_jsonb(public.workspace_save_project(workspace, NULL, input));
  ELSIF kind = 'meeting' THEN
    saved := to_jsonb(public.workspace_save_meeting(workspace, NULL, input));
  ELSE
    RAISE check_violation USING MESSAGE = 'Unknown create operation';
  END IF;
  INSERT INTO public.organization_agent_creates (organization_id, mutation_id, actor_id, kind, receipt)
    VALUES (workspace, mutation, auth.uid(), kind, saved);
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.relayops_create_once(uuid, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relayops_create_once(uuid, uuid, text, jsonb) TO authenticated;

CREATE TABLE public.organization_briefings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  cadence text NOT NULL CHECK (cadence IN ('daily', 'weekly')),
  period_start date NOT NULL,
  answer text NOT NULL CHECK (char_length(btrim(answer)) BETWEEN 1 AND 4000),
  source_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id, cadence, period_start),
  CHECK (cardinality(source_ids) <= 90)
);
ALTER TABLE public.organization_briefings ENABLE ROW LEVEL SECURITY;
CREATE POLICY briefings_read ON public.organization_briefings FOR SELECT TO authenticated USING (
  user_id = auth.uid() AND public.workspace_role(organization_id) IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM unnest(source_ids) AS source(id)
    WHERE NOT EXISTS (SELECT 1 FROM public.organization_meetings m
      WHERE m.id = source.id AND m.organization_id = organization_briefings.organization_id)
    AND NOT EXISTS (SELECT 1 FROM public.tasks t
      WHERE t.id = source.id AND t.organization_id = organization_briefings.organization_id)
  )
);
GRANT SELECT ON public.organization_briefings TO authenticated;

CREATE FUNCTION public.relayops_save_briefing(workspace uuid, frequency text, period date, summary text, sources uuid[])
RETURNS public.organization_briefings LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.organization_briefings;
BEGIN
  IF public.workspace_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  IF frequency NOT IN ('daily', 'weekly') OR period < ((now() AT TIME ZONE 'UTC')::date - 7)
      OR period > (now() AT TIME ZONE 'UTC')::date THEN RAISE check_violation; END IF;
  INSERT INTO public.organization_briefings (organization_id, user_id, cadence, period_start, answer, source_ids)
    VALUES (workspace, auth.uid(), frequency, period, summary, sources)
    ON CONFLICT (organization_id, user_id, cadence, period_start) DO UPDATE
      SET answer = excluded.answer, source_ids = excluded.source_ids
    RETURNING * INTO saved;
  PERFORM pg_advisory_xact_lock(hashtextextended(saved.id::text, 0));
  INSERT INTO public.notifications (user_id, organization_id, type, reference_id, message)
    SELECT auth.uid(), workspace, 'organization_briefing', saved.id,
      CASE WHEN frequency = 'daily' THEN 'Your daily organization briefing is ready' ELSE 'Your weekly organization progress report is ready' END
    WHERE NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = auth.uid()
      AND n.organization_id = workspace AND n.type = 'organization_briefing' AND n.reference_id = saved.id);
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.relayops_save_briefing(uuid, text, date, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relayops_save_briefing(uuid, text, date, text, uuid[]) TO authenticated;

COMMIT;
