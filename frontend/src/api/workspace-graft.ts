import { agentRequest } from './agent';

type ProjectProgress = {
  total: number; completed: number; overdue: number; blocked: number;
  visibility: 'own_tasks' | 'workspace';
};

export const hasWorkspaceGraft = Boolean(import.meta.env.VITE_FLOWTASK_GRAFT_WS_URL);

export async function projectProgressThroughGraft(workspaceId: string, projectId: string): Promise<ProjectProgress> {
  const { getProjectProgress } = await import('virtual:flowtask-workspace-graft');
  if (!getProjectProgress) throw new Error('The generated workspace Graft is unavailable.');
  const { credential } = await agentRequest<{ credential: string }>('/graft/project-progress/authorize', 'POST', { workspaceId, projectId });
  let timer: number | undefined;
  try {
    const value = await Promise.race([
      getProjectProgress(credential, projectId),
      new Promise<never>((_resolve, reject) => { timer = window.setTimeout(() => reject(new Error()), 10_000); }),
    ]);
    const response = JSON.parse(value) as { ok: boolean; data?: ProjectProgress };
    if (!response.ok || !response.data) throw new Error();
    return response.data;
  } catch {
    throw new Error('Graftcode could not load project progress. Check the Gateway and retry.');
  } finally { window.clearTimeout(timer); }
}
