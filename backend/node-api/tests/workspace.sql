-- Run after the application migrations in a disposable database as its owner.
BEGIN;
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('11111111-0000-4000-8000-000000000001', 'admin@example.test', now()),
  ('11111111-0000-4000-8000-000000000002', 'member@example.test', now()),
  ('11111111-0000-4000-8000-000000000003', 'other@example.test', now()),
  ('11111111-0000-4000-8000-000000000004', 'unverified@example.test', NULL);
INSERT INTO public.users (id, email, name) VALUES
  ('11111111-0000-4000-8000-000000000001', 'admin@example.test', 'Admin'),
  ('11111111-0000-4000-8000-000000000002', 'member@example.test', 'Salman'),
  ('11111111-0000-4000-8000-000000000003', 'other@example.test', 'Other'),
  ('11111111-0000-4000-8000-000000000004', 'unverified@example.test', 'Unverified')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;
UPDATE auth.users SET email = 'other-current@example.test'
  WHERE id = '11111111-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  admin uuid := '11111111-0000-4000-8000-000000000001';
  member uuid := '11111111-0000-4000-8000-000000000002';
  outsider uuid := '11111111-0000-4000-8000-000000000003';
  org uuid;
  other_org uuid;
  invite uuid;
  meeting uuid;
  editable_meeting uuid;
  editable_version uuid;
  edited public.organization_meetings;
  version uuid;
  task uuid;
  retry_task uuid := '33333333-0000-4000-8000-000000000001';
  manual_task jsonb;
  item uuid := '22222222-0000-4000-8000-000000000001';
  body jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', admin::text, true);
  org := (public.workspace_create('{"name":"First workspace"}')).id;
  IF public.workspace_role(org) <> 'admin' THEN RAISE EXCEPTION 'Creator not made admin'; END IF;
  invite := public.workspace_invite(org, 'member@example.test', 'member', repeat('a', 64));
  PERFORM set_config('request.jwt.claim.sub', outsider::text, true);
  other_org := (public.workspace_create('{"name":"Other workspace"}')).id;
  BEGIN
    PERFORM public.workspace_respond(invite, NULL, true);
    RAISE EXCEPTION 'An unrelated account accepted the invitation';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = org) THEN
    RAISE EXCEPTION 'Cross-organization read succeeded';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', member::text, true);
  IF NOT EXISTS (SELECT 1 FROM public.workspace_inbox() WHERE id = invite) THEN RAISE EXCEPTION 'Invitation not visible'; END IF;
  PERFORM public.workspace_respond(invite, NULL, true);
  IF public.workspace_role(org) <> 'member' THEN RAISE EXCEPTION 'Invitation did not grant member access'; END IF;
  BEGIN
    PERFORM public.workspace_add_member_by_email(org, 'other-current@example.test', 'member');
    RAISE EXCEPTION 'An ordinary member added another account';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.workspace_save_project(org, NULL, '{"name":"Forbidden","description":"","status":"active"}');
    RAISE EXCEPTION 'Member created a project';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', admin::text, true);
  manual_task := jsonb_build_object('user_id', member, 'title', 'Demo follow-up', 'description', '', 'priority', 'medium');
  IF (public.workspace_create_task_once(org, manual_task, retry_task)).id <> retry_task OR
      (public.workspace_create_task_once(org, manual_task, retry_task)).id <> retry_task THEN
    RAISE EXCEPTION 'Workspace creation did not preserve the reviewed request ID';
  END IF;
  editable_meeting := (public.workspace_save_meeting(org, NULL, jsonb_build_object(
    'title','Draft sync','description','Context','agenda','Frontend','starts_at',now() + interval '1 hour',
    'timezone','Asia/Kolkata','visibility','participants','status','scheduled','participants',jsonb_build_array(member)
  ))).id;
  editable_version := (public.workspace_save_analysis(org, editable_meeting, NULL, 'Original transcript',
    'original.txt', '{"overview":"Draft summary"}')).analysis_version;
  edited := public.workspace_update_meeting(org, editable_meeting, jsonb_build_object(
    'title','Updated sync','starts_at',now() + interval '2 hours','transcript','Updated transcript','analysis_version',editable_version
  ));
  IF edited.title <> 'Updated sync' OR edited.starts_at <> now() + interval '2 hours' OR
    edited.transcript <> 'Updated transcript' OR edited.source_name IS NOT NULL OR edited.analysis IS NOT NULL OR
    edited.analysis_version IS NULL OR edited.analysis_version = editable_version OR edited.timezone <> 'Asia/Kolkata' OR
    edited.description <> 'Context' OR edited.agenda <> 'Frontend' OR edited.visibility <> 'participants' OR
    edited.status <> 'scheduled' OR edited.participants <> ARRAY[member] THEN
    RAISE EXCEPTION 'Meeting edit did not update only its editable fields and transcript analysis';
  END IF;
  BEGIN
    PERFORM public.workspace_update_meeting(org, editable_meeting, jsonb_build_object(
      'title','Stale edit','starts_at',now(),'transcript','Stale transcript','analysis_version',editable_version
    ));
    RAISE EXCEPTION 'A stale transcript edit succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.organization_meetings WHERE id = editable_meeting AND title = 'Updated sync') THEN
    RAISE EXCEPTION 'A failed transcript edit changed meeting details';
  END IF;
  meeting := (public.workspace_save_meeting(org, NULL, jsonb_build_object(
    'title','Private planning','description','','agenda','Frontend','starts_at',now(),'timezone','UTC',
    'visibility','participants','status','completed','participants',jsonb_build_array(member)
  ))).id;
  version := (public.workspace_save_analysis(org, meeting, NULL, 'Salman will finish frontend by Friday.', NULL,
    jsonb_build_object('overview','Frontend follow-up','action_items',jsonb_build_array(jsonb_build_object('id',item))))).analysis_version;
  body := jsonb_build_array(jsonb_build_object('id',item,'user_id',member,'title','Finish frontend',
    'description','Review the frontend','priority','medium','due_date',now() - interval '5 minutes'));
  BEGIN
    PERFORM public.workspace_approve_team_tasks(org, meeting, version, body);
    RAISE EXCEPTION 'Agent approved action items from a participant-only meeting';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  SELECT id INTO task FROM public.workspace_approve_tasks(org, meeting, version, body);
  PERFORM public.workspace_approve_tasks(org, meeting, version, body);
  IF (SELECT count(*) FROM public.tasks WHERE organization_meeting_id = meeting) <> 1 THEN RAISE EXCEPTION 'Approval was duplicated'; END IF;
  BEGIN
    PERFORM public.workspace_delete_meeting(org, meeting);
    RAISE EXCEPTION 'Deletion of a meeting with approved tasks succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.workspace_update_meeting(org, meeting, jsonb_build_object(
      'title','Changed approved meeting','starts_at',now(),'transcript','Changed approved transcript','analysis_version',version
    ));
    RAISE EXCEPTION 'A transcript edit succeeded after task approval';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  edited := public.workspace_update_meeting(org, meeting, jsonb_build_object('title','Updated planning','starts_at',now()));
  IF edited.title <> 'Updated planning' OR edited.analysis_version IS DISTINCT FROM version THEN
    RAISE EXCEPTION 'A metadata-only edit changed approved analysis';
  END IF;
  BEGIN
    PERFORM public.workspace_approve_tasks(other_org, meeting, version, body);
    RAISE EXCEPTION 'Cross-workspace approval succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', member::text, true);
  IF (SELECT count(*) FROM public.notifications WHERE reference_id = retry_task AND type = 'task_assigned') <> 1 THEN
    RAISE EXCEPTION 'Retry inserted a second assignment notification';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_meetings WHERE id = meeting) THEN
    RAISE EXCEPTION 'Participant cannot see their meeting';
  END IF;
  BEGIN
    PERFORM public.workspace_delete_meeting(org, editable_meeting);
    RAISE EXCEPTION 'A member deleted a meeting';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.workspace_update_meeting(org, editable_meeting, jsonb_build_object('title','Forbidden','starts_at',now()));
    RAISE EXCEPTION 'A member updated a meeting';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.tasks WHERE id = task AND user_id = member AND due_date IS NOT NULL) THEN
    RAISE EXCEPTION 'Assigned task is missing from owner-scoped planner data';
  END IF;
  BEGIN
    PERFORM public.workspace_update_task(org, task, jsonb_build_object('user_id',outsider));
    RAISE EXCEPTION 'Member reassigned a task';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.workspace_refresh_reminders();
  PERFORM public.workspace_refresh_reminders();
  IF (SELECT count(*) FROM public.notifications WHERE reference_id = editable_meeting
    AND type IN ('organization_summary', 'organization_meeting_upcoming')) <> 2 THEN
    RAISE EXCEPTION 'Meeting notifications are missing or duplicated';
  END IF;
  IF (SELECT count(*) FROM public.notifications WHERE reference_id = task AND type = 'organization_task_overdue') <> 1 THEN
    RAISE EXCEPTION 'Overdue reminder was missing or duplicated';
  END IF;
  PERFORM public.workspace_add_task_update(org, task, '{"kind":"blocker","body":"Waiting on feedback"}');
  IF (SELECT organization_stage FROM public.tasks WHERE id = task) <> 'blocked' THEN RAISE EXCEPTION 'Blocker did not update stage'; END IF;
  PERFORM public.workspace_update_task(org, task, '{"stage":"done"}');
  IF NOT EXISTS (SELECT 1 FROM public.tasks WHERE id = task AND status = 'done' AND completed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Completion did not synchronize with personal task status';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', outsider::text, true);
  BEGIN
    PERFORM public.workspace_delete_meeting(other_org, editable_meeting);
    RAISE EXCEPTION 'Meeting deletion crossed workspace boundaries';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.workspace_update_meeting(other_org, editable_meeting, jsonb_build_object('title','Forbidden','starts_at',now()));
    RAISE EXCEPTION 'Meeting edit crossed workspace boundaries';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.organization_meetings WHERE id = meeting) THEN
    RAISE EXCEPTION 'Outsider could see a private meeting';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tasks WHERE id = task) OR EXISTS
    (SELECT 1 FROM public.organization_task_updates WHERE task_id = task) THEN
    RAISE EXCEPTION 'Outsider could see an assignment or blocker';
  END IF;

  IF has_function_privilege('anon', 'public.workspace_add_member_by_email(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous users have execute access to direct member addition';
  END IF;
  IF has_function_privilege('anon', 'public.workspace_update_meeting(uuid,uuid,jsonb)', 'EXECUTE') OR
    has_function_privilege('anon', 'public.workspace_delete_meeting(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous users have execute access to meeting updates or deletion';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', admin::text, true);
  BEGIN
    PERFORM public.workspace_add_member_by_email(org, 'other-current@example.test', 'admin');
    RAISE EXCEPTION 'Direct addition assigned the admin role';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.workspace_add_member_by_email(org, 'unverified@example.test', 'member');
    RAISE EXCEPTION 'Direct addition matched an unverified email';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.workspace_add_member_by_email(org, 'other@example.test', 'member');
    RAISE EXCEPTION 'Direct addition matched a stale profile email';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  IF public.workspace_add_member_by_email(org, '  Other-Current@Example.Test  ', 'manager') IS NOT TRUE THEN
    RAISE EXCEPTION 'Direct addition did not match the verified Auth email';
  END IF;
  IF public.workspace_add_member_by_email(org, 'other-current@example.test', 'member') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Direct addition did not report existing membership';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', outsider::text, true);
  IF public.workspace_role(org) IS DISTINCT FROM 'manager' THEN
    RAISE EXCEPTION 'Repeated direct addition changed the member role';
  END IF;
  PERFORM public.workspace_delete_meeting(org, editable_meeting);
  IF EXISTS (SELECT 1 FROM public.organization_meetings WHERE id = editable_meeting) THEN
    RAISE EXCEPTION 'Manager deletion left the meeting in the workspace';
  END IF;
  BEGIN
    PERFORM public.workspace_add_member_by_email(org, 'unverified@example.test', 'member');
    RAISE EXCEPTION 'A manager performed admin-only direct addition';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub', member::text, true);
  PERFORM public.workspace_refresh_reminders();
  IF EXISTS (SELECT 1 FROM public.notifications WHERE reference_id = editable_meeting) THEN
    RAISE EXCEPTION 'Deleted meeting left a notification in the participant inbox';
  END IF;
END;
$$;

ROLLBACK;
