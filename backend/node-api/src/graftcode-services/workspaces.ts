import { allRows, invoke, ReceiverError, result, uuid, workspace, type Context } from './database.js';
import { taskRows } from './tasks.js';

export async function members(context: Context) {
  const id = workspace(context);
  const directory = await allRows<{ user_id: string; name: string; role: string }>((from, to) =>
    context.db.rpc('workspace_directory', { workspace: id }).order('user_id').range(from, to));
  return directory.map(({ user_id, name, role }) => ({ user_id, name, role }));
}

export async function workload(context: Context, projectId: string) {
  const [directory, tasks] = await Promise.all([members(context), taskRows(context, projectId)]);
  const visibleMembers = context.workspaceRole === 'member' ? directory.filter((member) => member.user_id === context.userId) : directory;
  const counts = new Map(visibleMembers.map((member) => [member.user_id, {
    ...member, open: 0, overdue: 0, blocked: 0, highPriority: 0, completed: 0,
  }]));
  const now = new Date().toISOString();
  for (const task of tasks) {
    const member = counts.get(task.user_id);
    if (!member) continue;
    if (task.status === 'done') {
      member.completed += 1;
      continue;
    }
    member.open += 1;
    if (task.due_date && Date.parse(task.due_date) < Date.parse(now)) member.overdue += 1;
    if (task.organization_stage === 'blocked') member.blocked += 1;
    if (task.priority === 'high') member.highPriority += 1;
  }
  return [...counts.values()];
}

export async function project(context: Context, projectId: string) {
  const row = result(await context.db.from('organization_projects').select('id,name,status')
    .eq('organization_id', workspace(context)).eq('id', uuid.parse(projectId)).maybeSingle());
  if (!row) throw new ReceiverError('NOT_FOUND');
  return row;
}

export async function progress(context: Context, projectId: string) {
  const [item, tasks] = await Promise.all([project(context, projectId), taskRows(context, projectId)]);
  const completed = tasks.filter((task) => task.status === 'done').length;
  return {
    project: item, visibility: context.workspaceRole === 'member' ? 'own_tasks' : 'workspace',
    total: tasks.length, completed, open: tasks.length - completed,
    blocked: tasks.filter((task) => task.organization_stage === 'blocked').length,
    overdue: tasks.filter((task) => task.status !== 'done' && task.due_date && Date.parse(task.due_date) < Date.now()).length,
    completionPercent: tasks.length ? Math.round(completed / tasks.length * 100) : 0,
  };
}

export class WorkspaceService {
  /** List the workspaces and roles available to the current user. */
  static getWorkspaces(credential: string): Promise<string> {
    return invoke('getWorkspaces', credential, {}, false, async ({ db, userId }) =>
      allRows((from, to) => db.from('organization_members').select('role,organization:organizations(id,name)')
        .eq('user_id', userId).order('organization_id').range(from, to)));
  }

  /** List names, member IDs and roles in the selected workspace. */
  static getWorkspaceMembers(credential: string): Promise<string> {
    return invoke('getWorkspaceMembers', credential, {}, false, members);
  }

  /** List projects in the selected workspace. */
  static getWorkspaceProjects(credential: string): Promise<string> {
    return invoke('getWorkspaceProjects', credential, {}, false, async (context) =>
      allRows((from, to) => context.db.from('organization_projects').select('id,name,status')
        .eq('organization_id', workspace(context)).order('id').range(from, to)));
  }

  /** Calculate current progress for a single project ID from visible task rows. */
  static getProjectProgress(credential: string, projectId: string): Promise<string> {
    return invoke('getProjectProgress', credential, { projectId }, false, (context) => progress(context, projectId));
  }

  /** Count open, overdue, high-priority and blocked tasks per member. Empty projectId uses the whole workspace. */
  static getMemberWorkload(credential: string, projectId: string): Promise<string> {
    return invoke('getMemberWorkload', credential, { projectId }, false, (context) => workload(context, projectId));
  }

  /** Get open workspace assignments for the given project, or the whole workspace with an empty projectId. */
  static getPendingAssignments(credential: string, projectId: string): Promise<string> {
    return invoke('getPendingAssignments', credential, { projectId }, false, async (context) => {
      workspace(context);
      const tasks = (await taskRows(context, projectId)).filter((task) => task.status !== 'done');
      return { total: tasks.length, tasks: tasks.slice(0, 40).map(({ id, user_id, title, due_date, priority, organization_stage }) =>
        ({ id, user_id, title, due_date, priority, organization_stage })) };
    });
  }
}
