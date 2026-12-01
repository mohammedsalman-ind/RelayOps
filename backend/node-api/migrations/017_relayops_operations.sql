BEGIN;

ALTER TABLE public.organization_members
  ADD COLUMN relay_role text CHECK (relay_role IN ('owner','admin','department_head','project_manager','team_member')),
  ADD COLUMN skills text[] NOT NULL DEFAULT '{}' CHECK (cardinality(skills) <= 30),
  ADD COLUMN availability text NOT NULL DEFAULT 'available' CHECK (availability IN ('available','limited','unavailable')),
  ADD COLUMN weekly_capacity_hours numeric(5,2) CHECK (weekly_capacity_hours BETWEEN 0 AND 168);

WITH ranked AS (
  SELECT organization_id, user_id, role,
    row_number() OVER (PARTITION BY organization_id ORDER BY (role = 'admin') DESC, joined_at, user_id) AS position
  FROM public.organization_members
)
UPDATE public.organization_members m
SET relay_role = CASE WHEN ranked.position = 1 THEN 'owner'
    WHEN ranked.role = 'admin' THEN 'admin' WHEN ranked.role = 'manager' THEN 'project_manager' ELSE 'team_member' END,
  role = CASE WHEN ranked.position = 1 THEN 'admin' ELSE ranked.role END
FROM ranked WHERE m.organization_id = ranked.organization_id AND m.user_id = ranked.user_id;

ALTER TABLE public.organization_members ALTER COLUMN relay_role SET NOT NULL;
CREATE UNIQUE INDEX organization_one_owner ON public.organization_members (organization_id) WHERE relay_role = 'owner';

CREATE FUNCTION public.relay_sync_member_role() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.relay_role IS NULL THEN
    NEW.relay_role := CASE NEW.role WHEN 'admin' THEN 'admin' WHEN 'manager' THEN 'project_manager' ELSE 'team_member' END;
  END IF;
  NEW.role := CASE NEW.relay_role WHEN 'owner' THEN 'admin' WHEN 'admin' THEN 'admin'
    WHEN 'department_head' THEN 'manager' WHEN 'project_manager' THEN 'manager' ELSE 'member' END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER relay_member_role BEFORE INSERT OR UPDATE OF relay_role, role ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.relay_sync_member_role();

CREATE OR REPLACE FUNCTION public.workspace_create(settings jsonb) RETURNS public.organizations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE workspace public.organizations;
BEGIN
  IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  INSERT INTO public.organizations (name, description, logo_url)
    VALUES (settings->>'name', coalesce(settings->>'description', ''), settings->>'logo_url') RETURNING * INTO workspace;
  INSERT INTO public.organization_members (organization_id, user_id, role, relay_role)
    VALUES (workspace.id, auth.uid(), 'admin', 'owner');
  RETURN workspace;
END;
$$;

CREATE FUNCTION public.relay_role(workspace uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT relay_role FROM public.organization_members WHERE organization_id = workspace AND user_id = auth.uid();
$$;

CREATE TABLE public.organization_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  head_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, head_id) REFERENCES public.organization_members (organization_id, user_id) ON DELETE SET NULL (head_id)
);
CREATE UNIQUE INDEX organization_department_name ON public.organization_departments (organization_id, lower(name));

CREATE TABLE public.organization_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  department_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, department_id, id),
  FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments (organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX organization_team_name ON public.organization_teams (organization_id, department_id, lower(name));

ALTER TABLE public.organization_members
  ADD COLUMN department_id uuid,
  ADD COLUMN team_id uuid,
  ADD CHECK (team_id IS NULL OR department_id IS NOT NULL),
  ADD FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments (organization_id, id) ON DELETE SET NULL (department_id),
  ADD FOREIGN KEY (organization_id, department_id, team_id) REFERENCES public.organization_teams (organization_id, department_id, id) ON DELETE SET NULL (team_id);

CREATE FUNCTION public.relay_detach_department_members() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.organization_members SET department_id = NULL, team_id = NULL
    WHERE organization_id = OLD.organization_id AND department_id = OLD.id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.relay_detach_department_members() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER relay_detach_department_members BEFORE DELETE ON public.organization_departments
FOR EACH ROW EXECUTE FUNCTION public.relay_detach_department_members();

ALTER TABLE public.organization_projects
  ADD COLUMN department_id uuid,
  ADD COLUMN manager_id uuid,
  ADD COLUMN starts_on date,
  ADD COLUMN ends_on date,
  ADD CHECK (starts_on <= ends_on),
  ADD FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments (organization_id, id) ON DELETE SET NULL (department_id),
  ADD FOREIGN KEY (organization_id, manager_id) REFERENCES public.organization_members (organization_id, user_id) ON DELETE SET NULL (manager_id);

CREATE TABLE public.organization_project_members (
  organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (project_id, user_id),
  FOREIGN KEY (organization_id, project_id) REFERENCES public.organization_projects (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES public.organization_members (organization_id, user_id) ON DELETE CASCADE
);

CREATE TABLE public.organization_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  due_on date,
  completed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, project_id) REFERENCES public.organization_projects (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX organization_milestones_project ON public.organization_milestones (organization_id, project_id, due_on);

ALTER TABLE public.tasks
  ADD COLUMN creator_id uuid REFERENCES public.users ON DELETE SET NULL,
  ADD COLUMN department_id uuid,
  ADD COLUMN estimated_hours numeric(6,2) CHECK (estimated_hours BETWEEN 0 AND 1000),
  ADD COLUMN verified_by uuid REFERENCES public.users ON DELETE SET NULL,
  ADD COLUMN verified_at timestamptz,
  ADD CONSTRAINT task_relay_scope CHECK (organization_id IS NOT NULL OR
    (creator_id IS NULL AND department_id IS NULL AND estimated_hours IS NULL AND verified_by IS NULL AND verified_at IS NULL)),
  ADD FOREIGN KEY (organization_id, department_id) REFERENCES public.organization_departments (organization_id, id) ON DELETE SET NULL (department_id);

WITH historical_creators AS (
  SELECT DISTINCT ON (task_id) task_id, actor_id
  FROM public.organization_activity
  WHERE task_id IS NOT NULL AND actor_id IS NOT NULL AND kind IN ('task_assigned','task_created')
  ORDER BY task_id, created_at, id
)
UPDATE public.tasks t SET creator_id = a.actor_id FROM historical_creators a
WHERE t.id = a.task_id AND t.organization_id IS NOT NULL;

CREATE TABLE public.organization_task_dependencies (
  task_id uuid NOT NULL REFERENCES public.tasks ON DELETE CASCADE,
  depends_on_task_id uuid NOT NULL REFERENCES public.tasks ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
CREATE INDEX organization_dependency_source ON public.organization_task_dependencies (depends_on_task_id);

CREATE TABLE public.organization_task_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.tasks ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  url text NOT NULL CHECK (char_length(url) <= 2000 AND url ~ '^https?://[^[:space:]]+$'),
  created_by uuid REFERENCES public.users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_attachment_task ON public.organization_task_attachments (task_id, created_at);

CREATE TABLE public.organization_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users ON DELETE SET NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created','updated','deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_audit_recent ON public.organization_audit_events (organization_id, created_at DESC);

ALTER TABLE public.organization_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_task_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_task_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY relay_departments_read ON public.organization_departments FOR SELECT TO authenticated USING (public.workspace_role(organization_id) IS NOT NULL);
CREATE POLICY relay_teams_read ON public.organization_teams FOR SELECT TO authenticated USING (public.workspace_role(organization_id) IS NOT NULL);
CREATE POLICY relay_project_members_read ON public.organization_project_members FOR SELECT TO authenticated USING (public.workspace_role(organization_id) IS NOT NULL);
CREATE POLICY relay_milestones_read ON public.organization_milestones FOR SELECT TO authenticated USING (public.workspace_role(organization_id) IS NOT NULL);
CREATE POLICY relay_dependencies_read ON public.organization_task_dependencies FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.tasks WHERE id = task_id) AND EXISTS (SELECT 1 FROM public.tasks WHERE id = depends_on_task_id));
CREATE POLICY relay_attachments_read ON public.organization_task_attachments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks WHERE id = task_id));
CREATE POLICY relay_audit_read ON public.organization_audit_events FOR SELECT TO authenticated USING (
  public.workspace_role(organization_id) IS NOT NULL AND (entity_type <> 'task' OR EXISTS (SELECT 1 FROM public.tasks WHERE id = entity_id)));

REVOKE ALL ON TABLE public.organization_departments, public.organization_teams, public.organization_project_members,
  public.organization_milestones, public.organization_task_dependencies, public.organization_task_attachments, public.organization_audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.organization_departments, public.organization_teams, public.organization_project_members,
  public.organization_milestones, public.organization_task_dependencies, public.organization_task_attachments, public.organization_audit_events TO authenticated;

CREATE FUNCTION public.relay_can_manage_department(workspace uuid, department uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.relay_role(workspace) IN ('owner','admin'), false)
    OR (public.relay_role(workspace) = 'department_head' AND EXISTS (
      SELECT 1 FROM public.organization_departments WHERE organization_id = workspace AND id = department AND head_id = auth.uid()));
$$;

CREATE FUNCTION public.relay_can_manage_project(workspace uuid, project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_projects p WHERE p.organization_id = workspace AND p.id = project
    AND (public.relay_can_manage_department(workspace, p.department_id)
      OR (public.relay_role(workspace) = 'project_manager' AND p.manager_id = auth.uid())));
$$;

CREATE FUNCTION public.relay_set_role(workspace uuid, member uuid, new_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_role text;
DECLARE current_role text;
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = workspace FOR UPDATE;
  actor_role := public.relay_role(workspace);
  IF actor_role IS NULL OR actor_role NOT IN ('owner','admin') THEN RAISE insufficient_privilege; END IF;
  IF new_role IS NULL OR new_role NOT IN ('owner','admin','department_head','project_manager','team_member') THEN RAISE check_violation; END IF;
  SELECT m.relay_role INTO STRICT current_role FROM public.organization_members m WHERE m.organization_id = workspace AND m.user_id = member;
  IF member = auth.uid() OR current_role = 'owner' THEN RAISE insufficient_privilege; END IF;
  IF actor_role = 'admin' AND (current_role = 'admin' OR new_role IN ('owner','admin')) THEN RAISE insufficient_privilege; END IF;
  IF new_role = 'owner' THEN
    UPDATE public.organization_members SET relay_role = 'admin' WHERE organization_id = workspace AND user_id = auth.uid();
  END IF;
  UPDATE public.organization_members SET relay_role = new_role WHERE organization_id = workspace AND user_id = member;
END;
$$;

CREATE OR REPLACE FUNCTION public.workspace_set_role(workspace uuid, member uuid, new_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF new_role IS NULL OR new_role NOT IN ('admin','manager','member') THEN RAISE check_violation; END IF;
  PERFORM public.relay_set_role(workspace, member, CASE new_role WHEN 'manager' THEN 'project_manager' WHEN 'member' THEN 'team_member' ELSE 'admin' END);
END;
$$;

-- User-scoped reads see exactly the same tasks and linked records as the legacy workspace.
CREATE FUNCTION public.relay_operations(workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE member_role text := public.relay_role(workspace);
BEGIN
  IF member_role IS NULL THEN RAISE insufficient_privilege; END IF;
  RETURN jsonb_build_object('role', member_role,
    'departments', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.name, d.id) FROM public.organization_departments d WHERE d.organization_id = workspace), '[]'),
    'teams', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.name, t.id) FROM public.organization_teams t WHERE t.organization_id = workspace), '[]'),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'relay_role', m.relay_role,
      'department_id', m.department_id, 'team_id', m.team_id, 'skills', m.skills,
      'availability', m.availability, 'weekly_capacity_hours', m.weekly_capacity_hours) ORDER BY m.user_id)
      FROM public.organization_members m WHERE m.organization_id = workspace), '[]'),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'department_id', p.department_id, 'manager_id', p.manager_id,
      'starts_on', p.starts_on, 'ends_on', p.ends_on, 'member_ids', coalesce((SELECT jsonb_agg(pm.user_id ORDER BY pm.user_id)
        FROM public.organization_project_members pm WHERE pm.project_id = p.id), '[]')) ORDER BY p.id)
      FROM public.organization_projects p WHERE p.organization_id = workspace), '[]'),
    'milestones', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.due_on, m.id) FROM public.organization_milestones m WHERE m.organization_id = workspace), '[]'),
    'tasks', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'creator_id', t.creator_id, 'department_id', t.department_id,
      'estimated_hours', t.estimated_hours, 'verified_by', t.verified_by, 'verified_at', t.verified_at) ORDER BY t.id)
      FROM public.tasks t WHERE t.organization_id = workspace), '[]'),
    'dependencies', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.task_id, d.depends_on_task_id) FROM public.organization_task_dependencies d
      JOIN public.tasks t ON t.id = d.task_id WHERE t.organization_id = workspace), '[]'),
    'attachments', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at, a.id) FROM public.organization_task_attachments a
      JOIN public.tasks t ON t.id = a.task_id WHERE t.organization_id = workspace), '[]'),
    'activity', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC, a.id) FROM (
      SELECT * FROM public.organization_audit_events WHERE organization_id = workspace ORDER BY created_at DESC, id LIMIT 100) a), '[]'));
END;
$$;

CREATE FUNCTION public.relay_audit(workspace uuid, category text, entity uuid, event text) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.organization_audit_events (organization_id, actor_id, entity_type, entity_id, action)
  VALUES (workspace, auth.uid(), category, entity, event);
$$;

CREATE FUNCTION public.relay_save_department(workspace uuid, department uuid, input jsonb) RETURNS public.organization_departments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.organization_departments;
DECLARE administrator boolean := coalesce(public.relay_role(workspace) IN ('owner','admin'), false);
BEGIN
  IF NOT administrator AND NOT public.relay_can_manage_department(workspace, department) THEN RAISE insufficient_privilege; END IF;
  IF NOT administrator AND input ? 'head_id' THEN RAISE insufficient_privilege; END IF;
  IF department IS NULL THEN
    INSERT INTO public.organization_departments (organization_id, name, description, head_id)
      VALUES (workspace, btrim(input->>'name'), coalesce(input->>'description', ''), (input->>'head_id')::uuid) RETURNING * INTO saved;
  ELSE
    UPDATE public.organization_departments SET name = btrim(input->>'name'), description = coalesce(input->>'description', ''),
      head_id = CASE WHEN input ? 'head_id' THEN (input->>'head_id')::uuid ELSE head_id END
      WHERE organization_id = workspace AND id = department RETURNING * INTO STRICT saved;
  END IF;
  PERFORM public.relay_audit(workspace, 'department', saved.id, CASE WHEN department IS NULL THEN 'created' ELSE 'updated' END);
  RETURN saved;
END;
$$;

CREATE FUNCTION public.relay_delete_department(workspace uuid, department uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.relay_role(workspace) IN ('owner','admin'), false) THEN RAISE insufficient_privilege; END IF;
  DELETE FROM public.organization_departments WHERE organization_id = workspace AND id = department;
  IF NOT FOUND THEN RAISE no_data_found; END IF;
  PERFORM public.relay_audit(workspace, 'department', department, 'deleted');
END;
$$;

CREATE FUNCTION public.relay_save_team(workspace uuid, team uuid, input jsonb) RETURNS public.organization_teams
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.organization_teams;
DECLARE target_department uuid := (input->>'department_id')::uuid;
DECLARE current_department uuid;
BEGIN
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  IF NOT public.relay_can_manage_department(workspace, target_department) THEN RAISE insufficient_privilege; END IF;
  IF team IS NULL THEN
    INSERT INTO public.organization_teams (organization_id, department_id, name, description)
      VALUES (workspace, target_department, btrim(input->>'name'), coalesce(input->>'description', '')) RETURNING * INTO saved;
  ELSE
    SELECT department_id INTO STRICT current_department FROM public.organization_teams WHERE organization_id = workspace AND id = team FOR UPDATE;
    IF NOT public.relay_can_manage_department(workspace, current_department) THEN RAISE insufficient_privilege; END IF;
    UPDATE public.organization_teams SET department_id = target_department, name = btrim(input->>'name'), description = coalesce(input->>'description', '')
      WHERE organization_id = workspace AND id = team RETURNING * INTO saved;
  END IF;
  PERFORM public.relay_audit(workspace, 'team', saved.id, CASE WHEN team IS NULL THEN 'created' ELSE 'updated' END);
  RETURN saved;
END;
$$;

CREATE FUNCTION public.relay_delete_team(workspace uuid, team uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_department uuid;
BEGIN
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT department_id INTO STRICT current_department FROM public.organization_teams WHERE organization_id = workspace AND id = team FOR UPDATE;
  IF NOT public.relay_can_manage_department(workspace, current_department) THEN RAISE insufficient_privilege; END IF;
  DELETE FROM public.organization_teams WHERE organization_id = workspace AND id = team;
  PERFORM public.relay_audit(workspace, 'team', team, 'deleted');
END;
$$;

CREATE FUNCTION public.relay_update_member(workspace uuid, member uuid, input jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_member public.organization_members;
DECLARE target_department uuid;
DECLARE target_team uuid;
DECLARE administrator boolean;
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = workspace FOR UPDATE;
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT current_member FROM public.organization_members m WHERE m.organization_id = workspace AND m.user_id = member FOR UPDATE;
  administrator := public.relay_role(workspace) IN ('owner','admin');
  IF NOT administrator AND member <> auth.uid() AND NOT public.relay_can_manage_department(workspace, current_member.department_id)
    THEN RAISE insufficient_privilege; END IF;
  IF input ? 'relay_role' THEN
    PERFORM public.relay_set_role(workspace, member, input->>'relay_role');
  END IF;
  target_department := CASE WHEN input ? 'department_id' THEN (input->>'department_id')::uuid ELSE current_member.department_id END;
  target_team := CASE WHEN input ? 'team_id' THEN (input->>'team_id')::uuid
    WHEN target_department IS NOT DISTINCT FROM current_member.department_id THEN current_member.team_id END;
  IF NOT administrator AND (input ? 'department_id' OR input ? 'team_id') AND NOT (
    public.relay_can_manage_department(workspace, current_member.department_id) AND public.relay_can_manage_department(workspace, target_department))
    THEN RAISE insufficient_privilege; END IF;
  IF input ? 'skills' AND (jsonb_typeof(input->'skills') IS DISTINCT FROM 'array' OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(input->'skills') AS skill(value)
    WHERE jsonb_typeof(value) IS DISTINCT FROM 'string' OR char_length(btrim(value #>> '{}')) NOT BETWEEN 1 AND 60))
    THEN RAISE check_violation USING MESSAGE = 'Enter up to 30 skills with 1 to 60 characters each'; END IF;
  UPDATE public.organization_members SET department_id = target_department, team_id = target_team,
    skills = CASE WHEN input ? 'skills' THEN ARRAY(SELECT DISTINCT btrim(value) FROM jsonb_array_elements_text(input->'skills')) ELSE skills END,
    availability = CASE WHEN input ? 'availability' THEN input->>'availability' ELSE availability END,
    weekly_capacity_hours = CASE WHEN input ? 'weekly_capacity_hours' THEN (input->>'weekly_capacity_hours')::numeric ELSE weekly_capacity_hours END
  WHERE organization_id = workspace AND user_id = member;
  PERFORM public.relay_audit(workspace, 'member', member, 'updated');
END;
$$;

CREATE FUNCTION public.relay_update_project(workspace uuid, project uuid, input jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.relay_can_manage_project(workspace, project) THEN RAISE insufficient_privilege; END IF;
  IF (input ? 'department_id' OR input ? 'manager_id') AND NOT coalesce(public.relay_role(workspace) IN ('owner','admin'), false)
    THEN RAISE insufficient_privilege; END IF;
  UPDATE public.organization_projects SET department_id = CASE WHEN input ? 'department_id' THEN (input->>'department_id')::uuid ELSE department_id END,
    manager_id = CASE WHEN input ? 'manager_id' THEN (input->>'manager_id')::uuid ELSE manager_id END,
    starts_on = CASE WHEN input ? 'starts_on' THEN (input->>'starts_on')::date ELSE starts_on END,
    ends_on = CASE WHEN input ? 'ends_on' THEN (input->>'ends_on')::date ELSE ends_on END
    WHERE organization_id = workspace AND id = project;
  IF input ? 'member_ids' THEN
    IF jsonb_typeof(input->'member_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(input->'member_ids') > 150
      THEN RAISE check_violation USING MESSAGE = 'Select up to 150 project members'; END IF;
    DELETE FROM public.organization_project_members WHERE organization_id = workspace AND project_id = project;
    INSERT INTO public.organization_project_members (organization_id, project_id, user_id)
      SELECT DISTINCT workspace, project, value::uuid FROM jsonb_array_elements_text(input->'member_ids');
  END IF;
  PERFORM public.relay_audit(workspace, 'project', project, 'updated');
END;
$$;

CREATE FUNCTION public.relay_save_milestone(workspace uuid, project uuid, milestone uuid, input jsonb) RETURNS public.organization_milestones
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.organization_milestones;
DECLARE parent uuid := project;
BEGIN
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  IF milestone IS NOT NULL THEN
    SELECT project_id INTO STRICT parent FROM public.organization_milestones WHERE organization_id = workspace AND id = milestone FOR UPDATE;
  END IF;
  IF NOT public.relay_can_manage_project(workspace, parent) THEN RAISE insufficient_privilege; END IF;
  IF milestone IS NULL THEN
    INSERT INTO public.organization_milestones (organization_id, project_id, title, due_on, completed)
      VALUES (workspace, parent, btrim(input->>'title'), (input->>'due_on')::date, coalesce((input->>'completed')::boolean, false)) RETURNING * INTO saved;
  ELSE
    UPDATE public.organization_milestones SET title = CASE WHEN input ? 'title' THEN btrim(input->>'title') ELSE title END,
      due_on = CASE WHEN input ? 'due_on' THEN (input->>'due_on')::date ELSE due_on END,
      completed = CASE WHEN input ? 'completed' THEN (input->>'completed')::boolean ELSE completed END
      WHERE organization_id = workspace AND id = milestone RETURNING * INTO saved;
  END IF;
  PERFORM public.relay_audit(workspace, 'milestone', saved.id, CASE WHEN milestone IS NULL THEN 'created' ELSE 'updated' END);
  RETURN saved;
END;
$$;

CREATE FUNCTION public.relay_delete_milestone(workspace uuid, milestone uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE project uuid;
BEGIN
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT project_id INTO STRICT project FROM public.organization_milestones WHERE organization_id = workspace AND id = milestone FOR UPDATE;
  IF NOT public.relay_can_manage_project(workspace, project) THEN RAISE insufficient_privilege; END IF;
  DELETE FROM public.organization_milestones WHERE organization_id = workspace AND id = milestone;
  PERFORM public.relay_audit(workspace, 'milestone', milestone, 'deleted');
END;
$$;

CREATE FUNCTION public.relay_can_manage_task(item public.tasks) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.relay_can_manage_department(item.organization_id, item.department_id)
    OR public.relay_can_manage_project(item.organization_id, item.organization_project_id);
$$;

CREATE FUNCTION public.relay_update_task(workspace uuid, task uuid, input jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_task public.tasks;
DECLARE target_department uuid;
DECLARE prerequisites uuid[];
DECLARE manager boolean;
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = workspace FOR UPDATE;
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT current_task FROM public.tasks WHERE organization_id = workspace AND id = task FOR UPDATE;
  manager := public.relay_can_manage_task(current_task);
  IF NOT manager AND (current_task.user_id <> auth.uid() OR input - 'estimated_hours' <> '{}'::jsonb)
    THEN RAISE insufficient_privilege; END IF;
  target_department := CASE WHEN input ? 'department_id' THEN (input->>'department_id')::uuid ELSE current_task.department_id END;
  IF input ? 'department_id' AND target_department IS DISTINCT FROM current_task.department_id
    AND NOT public.relay_can_manage_department(workspace, target_department) THEN RAISE insufficient_privilege; END IF;
  IF (input->>'verified')::boolean IS TRUE AND current_task.organization_stage <> 'done'
    THEN RAISE check_violation USING MESSAGE = 'Complete the task before verifying it'; END IF;

  IF input ? 'dependencies' THEN
    IF jsonb_typeof(input->'dependencies') IS DISTINCT FROM 'array' OR jsonb_array_length(input->'dependencies') > 30
      THEN RAISE check_violation USING MESSAGE = 'Select up to 30 task dependencies'; END IF;
    prerequisites := ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(input->'dependencies'));
    IF EXISTS (SELECT 1 FROM unnest(prerequisites) AS prerequisite(id)
      WHERE NOT EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = prerequisite.id AND t.organization_id = workspace))
      THEN RAISE check_violation USING MESSAGE = 'Dependencies must be tasks in this organization'; END IF;
    IF current_task.organization_stage = 'done' AND EXISTS (SELECT 1 FROM public.tasks
      WHERE id = ANY(prerequisites) AND organization_stage <> 'done')
      THEN RAISE check_violation USING MESSAGE = 'Reopen the task before adding an incomplete dependency'; END IF;
    IF EXISTS (WITH RECURSIVE reachable(id) AS (
        SELECT unnest(prerequisites)
        UNION
        SELECT d.depends_on_task_id FROM public.organization_task_dependencies d JOIN reachable r ON r.id = d.task_id
      ) SELECT 1 FROM reachable WHERE id = task)
      THEN RAISE check_violation USING MESSAGE = 'This dependency would create a cycle'; END IF;
    DELETE FROM public.organization_task_dependencies WHERE task_id = task AND NOT (depends_on_task_id = ANY(prerequisites));
    INSERT INTO public.organization_task_dependencies (task_id, depends_on_task_id)
      SELECT task, unnest(prerequisites) ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.tasks SET title = CASE WHEN input ? 'title' THEN btrim(input->>'title') ELSE title END,
    description = CASE WHEN input ? 'description' THEN input->>'description' ELSE description END,
    priority = CASE WHEN input ? 'priority' THEN input->>'priority' ELSE priority END,
    department_id = target_department,
    estimated_hours = CASE WHEN input ? 'estimated_hours' THEN (input->>'estimated_hours')::numeric ELSE estimated_hours END,
    verified_by = CASE WHEN NOT (input ? 'verified') THEN verified_by WHEN (input->>'verified')::boolean THEN auth.uid() END,
    verified_at = CASE WHEN NOT (input ? 'verified') THEN verified_at WHEN (input->>'verified')::boolean THEN now() END,
    updated_at = now()
  WHERE organization_id = workspace AND id = task;
  PERFORM public.relay_audit(workspace, 'task', task, 'updated');
END;
$$;

CREATE FUNCTION public.relay_save_task_attachment(workspace uuid, task uuid, input jsonb) RETURNS public.organization_task_attachments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_task public.tasks;
DECLARE saved public.organization_task_attachments;
BEGIN
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT current_task FROM public.tasks WHERE organization_id = workspace AND id = task;
  IF current_task.user_id <> auth.uid() AND NOT public.relay_can_manage_task(current_task) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO public.organization_task_attachments (task_id, name, url, created_by)
    VALUES (task, btrim(input->>'name'), input->>'url', auth.uid()) RETURNING * INTO saved;
  PERFORM public.relay_audit(workspace, 'task', task, 'updated');
  RETURN saved;
END;
$$;

CREATE FUNCTION public.relay_delete_task_attachment(workspace uuid, task uuid, attachment uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_task public.tasks;
BEGIN
  IF public.relay_role(workspace) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT current_task FROM public.tasks WHERE organization_id = workspace AND id = task;
  IF current_task.user_id <> auth.uid() AND NOT public.relay_can_manage_task(current_task) THEN RAISE insufficient_privilege; END IF;
  DELETE FROM public.organization_task_attachments
    WHERE task_id = task AND id = attachment AND (created_by = auth.uid() OR public.relay_can_manage_task(current_task));
  IF NOT FOUND THEN RAISE no_data_found; END IF;
  PERFORM public.relay_audit(workspace, 'task', task, 'updated');
END;
$$;

CREATE FUNCTION public.relay_task_defaults_and_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.organization_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.creator_id := coalesce(NEW.creator_id, auth.uid());
    IF NEW.department_id IS NULL THEN
      SELECT department_id INTO NEW.department_id FROM public.organization_projects
      WHERE organization_id = NEW.organization_id AND id = NEW.organization_project_id;
    END IF;
  ELSIF OLD.organization_stage IS DISTINCT FROM NEW.organization_stage THEN
    IF NEW.organization_stage <> 'done' THEN
      NEW.verified_at := NULL;
      NEW.verified_by := NULL;
    ELSIF EXISTS (SELECT 1 FROM public.organization_task_dependencies d JOIN public.tasks prerequisite ON prerequisite.id = d.depends_on_task_id
        WHERE d.task_id = NEW.id AND prerequisite.organization_stage <> 'done') THEN
      RAISE check_violation USING MESSAGE = 'Complete this task’s dependencies first';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER relay_task_fields BEFORE INSERT OR UPDATE OF organization_stage ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.relay_task_defaults_and_gate();

CREATE UNIQUE INDEX organization_dependency_notification_once ON public.notifications (user_id, reference_id)
  WHERE type = 'organization_dependency_complete';

CREATE FUNCTION public.relay_notify_dependencies_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE dependent uuid;
BEGIN
  FOR dependent IN SELECT task_id FROM public.organization_task_dependencies WHERE depends_on_task_id = NEW.id ORDER BY task_id LOOP
    -- Concurrent prerequisites for a shared dependent are checked in commit order.
    PERFORM pg_advisory_xact_lock(hashtextextended(dependent::text, 55178));
    INSERT INTO public.notifications (organization_id, user_id, reference_id, type, message)
    SELECT t.organization_id, t.user_id, t.id, 'organization_dependency_complete', 'Dependencies complete for "' || t.title || '"'
    FROM public.tasks t WHERE t.id = dependent AND t.organization_stage <> 'done'
      AND NOT EXISTS (SELECT 1 FROM public.organization_task_dependencies d JOIN public.tasks prerequisite ON prerequisite.id = d.depends_on_task_id
        WHERE d.task_id = dependent AND prerequisite.organization_stage <> 'done')
    ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER relay_dependency_notification AFTER UPDATE OF organization_stage ON public.tasks
  FOR EACH ROW WHEN (NEW.organization_stage = 'done' AND OLD.organization_stage IS DISTINCT FROM NEW.organization_stage)
  EXECUTE FUNCTION public.relay_notify_dependencies_complete();

CREATE FUNCTION public.relay_log_project_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.relay_audit(NEW.organization_id, 'project', NEW.id, CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END);
  RETURN NEW;
END;
$$;
CREATE TRIGGER relay_project_history AFTER INSERT OR UPDATE OF name, description, status ON public.organization_projects
  FOR EACH ROW EXECUTE FUNCTION public.relay_log_project_change();

REVOKE ALL ON FUNCTION public.relay_sync_member_role(), public.relay_can_manage_department(uuid,uuid),
  public.relay_can_manage_project(uuid,uuid), public.relay_set_role(uuid,uuid,text), public.relay_audit(uuid,text,uuid,text),
  public.relay_can_manage_task(public.tasks), public.relay_task_defaults_and_gate(), public.relay_notify_dependencies_complete(),
  public.relay_log_project_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.relay_role(uuid), public.relay_operations(uuid),
  public.relay_save_department(uuid,uuid,jsonb), public.relay_delete_department(uuid,uuid),
  public.relay_save_team(uuid,uuid,jsonb), public.relay_delete_team(uuid,uuid), public.relay_update_member(uuid,uuid,jsonb),
  public.relay_update_project(uuid,uuid,jsonb), public.relay_save_milestone(uuid,uuid,uuid,jsonb), public.relay_delete_milestone(uuid,uuid),
  public.relay_update_task(uuid,uuid,jsonb), public.relay_save_task_attachment(uuid,uuid,jsonb), public.relay_delete_task_attachment(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.relay_role(uuid), public.relay_operations(uuid),
  public.relay_save_department(uuid,uuid,jsonb), public.relay_delete_department(uuid,uuid),
  public.relay_save_team(uuid,uuid,jsonb), public.relay_delete_team(uuid,uuid), public.relay_update_member(uuid,uuid,jsonb),
  public.relay_update_project(uuid,uuid,jsonb), public.relay_save_milestone(uuid,uuid,uuid,jsonb), public.relay_delete_milestone(uuid,uuid),
  public.relay_update_task(uuid,uuid,jsonb), public.relay_save_task_attachment(uuid,uuid,jsonb), public.relay_delete_task_attachment(uuid,uuid,uuid) TO authenticated;

COMMIT;
