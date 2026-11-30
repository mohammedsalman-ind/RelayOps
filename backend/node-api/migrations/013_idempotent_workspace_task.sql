BEGIN;

-- A reviewed request keeps the same ID on retries. Legacy callers ask
-- workspace_create_task for a fresh database-generated task ID.
CREATE FUNCTION public.workspace_create_task_once(workspace uuid, input jsonb, request_id uuid) RETURNS public.tasks
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE created public.tasks;
DECLARE target uuid := (input->>'user_id')::uuid;
BEGIN
  IF NOT public.workspace_can_manage(workspace) THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = workspace AND user_id = target)
  THEN RAISE check_violation USING MESSAGE = 'Assignee must belong to this workspace'; END IF;
  INSERT INTO public.tasks (id, user_id, title, description, due_date, priority, context, organization_id,
    organization_project_id, organization_stage)
  VALUES (request_id, target, input->>'title', input->>'description', (input->>'due_date')::timestamptz,
    input->>'priority', 'work', workspace, (input->>'project_id')::uuid, 'todo')
  ON CONFLICT (id) DO NOTHING RETURNING * INTO created;
  IF NOT FOUND THEN
    SELECT t.* INTO created FROM public.tasks t WHERE t.id = request_id AND t.organization_id = workspace
      AND t.organization_meeting_id IS NULL AND EXISTS (
        SELECT 1 FROM public.organization_activity a
        WHERE a.task_id = t.id AND a.actor_id = auth.uid() AND a.kind = 'task_assigned'
      );
    IF NOT FOUND THEN RAISE unique_violation USING MESSAGE = 'Task id is already in use'; END IF;
    RETURN created;
  END IF;
  INSERT INTO public.organization_activity (organization_id, actor_id, task_id, kind)
    VALUES (workspace, auth.uid(), created.id, 'task_assigned');
  INSERT INTO public.notifications (user_id, type, reference_id, message, organization_id)
    VALUES (target, 'task_assigned', created.id, 'You were assigned "' || created.title || '"', workspace);
  RETURN created;
END;
$$;

REVOKE ALL ON FUNCTION public.workspace_create_task_once(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_create_task_once(uuid, jsonb, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.workspace_create_task(workspace uuid, input jsonb) RETURNS public.tasks
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.workspace_create_task_once(workspace, input, gen_random_uuid());
$$;

CREATE FUNCTION public.workspace_approve_team_tasks(workspace uuid, meeting uuid, version uuid, items jsonb)
RETURNS SETOF public.tasks LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.workspace_can_manage(workspace) THEN RAISE insufficient_privilege; END IF;
  PERFORM 1 FROM public.organization_meetings m WHERE m.id = meeting AND m.organization_id = workspace
    AND m.visibility = 'team' FOR UPDATE;
  IF NOT FOUND THEN RAISE no_data_found; END IF;
  RETURN QUERY SELECT * FROM public.workspace_approve_tasks(workspace, meeting, version, items);
END;
$$;
REVOKE ALL ON FUNCTION public.workspace_approve_team_tasks(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_approve_team_tasks(uuid, uuid, uuid, jsonb) TO authenticated;

COMMIT;
