import { useCallback, useEffect, useState } from 'react';
import { workspaceRequest } from '../../../api/workspaces';
import { useAuthStore } from '../../../store/authStore';
import { messageFor, useAction, type WorkspaceProps } from './workspaceState';

export const relayRoleLabels = {
  owner: 'Organization Owner', admin: 'Admin', department_head: 'Department Head',
  project_manager: 'Project Manager', team_member: 'Team Member',
} as const;
export const availabilityLabels = { available: 'Available', limited: 'Limited', unavailable: 'Unavailable' } as const;

export type RelayRole = keyof typeof relayRoleLabels;
export type Availability = keyof typeof availabilityLabels;
export type Entry = { id: string; name: string; description: string };
export type Department = Entry & { head_id: string | null };
export type Team = Entry & { department_id: string };
export type Profile = {
  user_id: string; relay_role: RelayRole; department_id: string | null; team_id: string | null;
  skills: string[]; availability: Availability; weekly_capacity_hours: number | null;
};
export type ProjectPlan = { id: string; department_id: string | null; manager_id: string | null; starts_on: string | null; ends_on: string | null; member_ids: string[] };
export type Milestone = { id: string; project_id: string; title: string; due_on: string | null; completed: boolean };
export type TaskProperties = { id: string; creator_id: string | null; department_id: string | null; estimated_hours: number | null; verified_by: string | null; verified_at: string | null };
export type Dependency = { task_id: string; depends_on_task_id: string };
export type Attachment = { id: string; task_id: string; name: string; url: string; created_by: string | null; created_at: string };
export type AuditEvent = { id: string; actor_id: string | null; entity_type: string; entity_id: string; action: string; created_at: string };

export type OperationsSnapshot = {
  role: RelayRole; departments: Department[]; teams: Team[]; members: Profile[]; projects: ProjectPlan[];
  milestones: Milestone[]; tasks: TaskProperties[]; dependencies: Dependency[]; attachments: Attachment[]; activity: AuditEvent[];
};

export function useOperations({ data, refresh }: WorkspaceProps) {
  const base = `/${data.organization.id}/operations`;
  const user = useAuthStore((state) => state.user?.id);
  const [loaded, setLoaded] = useState<{ base: string; snapshot?: OperationsSnapshot; error?: string }>();
  const action = useAction();
  useEffect(() => {
    let active = true;
    workspaceRequest<OperationsSnapshot>(base)
      .then((snapshot) => { if (active) setLoaded({ base, snapshot }); })
      .catch((failure) => {
        const message = messageFor(failure);
        const error = message.includes('RelayOps database migration')
          ? 'Organization operations did not load. Check that migration 017_relayops_operations.sql is applied in Supabase.'
          : message;
        if (active) setLoaded({ base, error });
      });
    return () => { active = false; };
  }, [base, data]);
  const current = loaded?.base === base ? loaded : undefined;
  const { run } = action;
  const save = useCallback((path: string, method: string, message: string, input?: unknown, after?: () => void) => {
    void run(async () => {
      await workspaceRequest(base + path, method, input);
      after?.();
      await refresh();
    }, message);
  }, [base, refresh, run]);
  return { snapshot: current?.snapshot, error: current?.error, action, user, save };
}
