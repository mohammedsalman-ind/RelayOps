BEGIN;

-- Supabase projects with automatic Data API exposure disabled need explicit
-- table privileges. Existing policies continue to enforce row-level access.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tasks, public.meetings TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.notifications TO authenticated;

-- The Node API uses its server key for profile, legacy assignment, and
-- notification operations, and for cleaning up accounts.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.users, public.tasks, public.notifications, public.task_assignments TO service_role;
GRANT SELECT, DELETE ON TABLE public.meetings TO service_role;

COMMIT;
