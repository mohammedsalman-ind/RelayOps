BEGIN;

CREATE OR REPLACE FUNCTION public.workspace_update_meeting(workspace uuid, meeting uuid, input jsonb)
RETURNS public.organization_meetings LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_meeting public.organization_meetings;
BEGIN
  IF NOT public.workspace_can_manage(workspace) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO current_meeting FROM public.organization_meetings
    WHERE organization_id = workspace AND id = meeting FOR UPDATE;
  IF NOT FOUND THEN RAISE no_data_found; END IF;

  IF input ? 'transcript' THEN
    IF jsonb_typeof(input->'transcript') IS DISTINCT FROM 'string' OR char_length(input->>'transcript') > 80000 THEN
      RAISE check_violation USING MESSAGE = 'Enter a transcript of up to 80,000 characters';
    END IF;
    IF NOT (input ? 'analysis_version') THEN
      RAISE check_violation USING MESSAGE = 'The current transcript version is required';
    END IF;
    IF input->>'transcript' IS DISTINCT FROM current_meeting.transcript THEN
      PERFORM public.workspace_save_analysis(workspace, meeting, (input->>'analysis_version')::uuid,
        input->>'transcript', NULL, NULL);
    END IF;
  END IF;

  UPDATE public.organization_meetings SET title = input->>'title', starts_at = (input->>'starts_at')::timestamptz
    WHERE organization_id = workspace AND id = meeting RETURNING * INTO current_meeting;
  RETURN current_meeting;
END;
$$;

CREATE OR REPLACE FUNCTION public.workspace_delete_meeting(workspace uuid, meeting uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.workspace_can_manage(workspace) THEN RAISE insufficient_privilege; END IF;
  PERFORM 1 FROM public.organization_meetings WHERE organization_id = workspace AND id = meeting FOR UPDATE;
  IF NOT FOUND THEN RAISE no_data_found; END IF;

  IF EXISTS (SELECT 1 FROM public.tasks WHERE organization_id = workspace AND organization_meeting_id = meeting) THEN
    RAISE check_violation USING MESSAGE = 'Meetings with approved tasks cannot be deleted';
  END IF;

  DELETE FROM public.organization_meetings WHERE organization_id = workspace AND id = meeting;
  DELETE FROM public.notifications WHERE organization_id = workspace AND reference_id = meeting
    AND type IN ('organization_summary', 'organization_meeting_upcoming');
END;
$$;

-- Keep the meeting locked until its reminders are written so a concurrent
-- meeting deletion always removes them and cannot leave a stale reminder.
CREATE OR REPLACE FUNCTION public.workspace_refresh_reminders() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  INSERT INTO public.notifications (user_id, type, reference_id, message, organization_id)
    SELECT auth.uid(), CASE WHEN due_date < now() THEN 'organization_task_overdue' ELSE 'organization_task_due' END, id,
      CASE WHEN due_date < now() THEN 'Overdue: ' ELSE 'Due within 24 hours: ' END || title, organization_id
    FROM public.tasks WHERE user_id = auth.uid() AND public.workspace_role(organization_id) IS NOT NULL
      AND organization_stage <> 'done' AND due_date <= now() + interval '24 hours'
    ON CONFLICT DO NOTHING;
  INSERT INTO public.notifications (user_id, type, reference_id, message, organization_id)
    SELECT auth.uid(), 'organization_meeting_upcoming', m.id, 'Upcoming meeting: ' || m.title, m.organization_id
    FROM public.organization_meetings m
    WHERE auth.uid() = ANY(m.participants) AND public.workspace_can_see_meeting(m.organization_id, m.visibility, m.participants)
      AND m.status = 'scheduled' AND m.starts_at BETWEEN now() AND now() + interval '24 hours'
    FOR KEY SHARE OF m
    ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.workspace_update_meeting(uuid, uuid, jsonb), public.workspace_delete_meeting(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_update_meeting(uuid, uuid, jsonb), public.workspace_delete_meeting(uuid, uuid) TO authenticated;

COMMIT;
