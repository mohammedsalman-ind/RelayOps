BEGIN;

CREATE OR REPLACE FUNCTION public.workspace_add_member_by_email(workspace uuid, recipient text, new_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  recipient_id uuid;
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = workspace FOR UPDATE;
  IF public.workspace_role(workspace) IS DISTINCT FROM 'admin' THEN RAISE insufficient_privilege; END IF;
  IF new_role IS NULL OR new_role NOT IN ('manager', 'member') THEN
    RAISE check_violation USING MESSAGE = 'Choose the Member or Manager role';
  END IF;

  BEGIN
    SELECT account.id INTO STRICT recipient_id
    FROM auth.users account
    JOIN public.users profile ON profile.id = account.id
    WHERE lower(account.email) = lower(btrim(recipient))
      AND account.email_confirmed_at IS NOT NULL
      AND account.deleted_at IS NULL;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE no_data_found USING MESSAGE = 'No verified FlowTask account found for this email';
  END;

  INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (workspace, recipient_id, new_role)
    ON CONFLICT (organization_id, user_id) DO NOTHING;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.workspace_add_member_by_email(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_add_member_by_email(uuid, text, text) TO authenticated;

COMMIT;
