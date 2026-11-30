import { z } from 'zod';
import { invoke, ReceiverError } from './database.js';
import { taskRows } from './tasks.js';
import { progress, workload } from './workspaces.js';

export function dateWindow(start: string, end: string, maxDays: number) {
  const parse = z.string().datetime({ offset: true }).transform((date) => Date.parse(date));
  const from = parse.parse(start);
  const to = parse.parse(end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to - from > maxDays * 86_400_000) {
    throw new ReceiverError('INVALID_ARGUMENTS');
  }
  return { from, to };
}

export class AnalyticsService {
  /** Summarize visible completions and upcoming work over start and end ISO timestamps, with current overdue and blocked counts. */
  static getProductivitySummary(credential: string, projectId: string, start: string, end: string): Promise<string> {
    return invoke('getProductivitySummary', credential, { projectId, start, end }, false, async (context) => {
      const { from, to } = dateWindow(start, end, 90);
      const tasks = await taskRows(context, projectId);
      const now = Date.now();
      const inWindow = (value: string | null) => value && Date.parse(value) >= from && Date.parse(value) < to;
      const pending = tasks.filter((task) => task.status !== 'done');
      const completed = tasks.filter((task) => task.status === 'done');
      const report = (rows: typeof tasks) => ({ count: rows.length, tasks: rows.slice(0, 12).map(({ id, title, due_date }) => ({ id, title, due_date })) });
      return {
        pending: pending.length, completed: report(completed.filter((task) => inWindow(task.completed_at))),
        completionsWithoutTimestamp: completed.filter((task) => !task.completed_at).length,
        overdue: report(pending.filter((task) => task.due_date && Date.parse(task.due_date) < now)),
        blocked: report(pending.filter((task) => task.organization_stage === 'blocked')),
        upcoming: report(pending.filter((task) => inWindow(task.due_date) && Date.parse(task.due_date!) >= now)
          .sort((a, b) => Date.parse(a.due_date!) - Date.parse(b.due_date!))),
      };
    });
  }

  /** Get project health metrics including counts of blocked and overdue work. */
  static getProjectHealth(credential: string, projectId: string): Promise<string> {
    return invoke('getProjectHealth', credential, { projectId }, false, (context) => progress(context, projectId));
  }

  /** Count completed and outstanding visible tasks per workspace member. */
  static getTeamPerformance(credential: string, projectId: string): Promise<string> {
    return invoke('getTeamPerformance', credential, { projectId }, false, (context) => workload(context, projectId));
  }

  /** Count visible tasks by their current stage. */
  static getTaskCompletionStats(credential: string, projectId: string): Promise<string> {
    return invoke('getTaskCompletionStats', credential, { projectId }, false, async (context) => {
      const tasks = await taskRows(context, projectId);
      const stageCounts: Record<string, number> = {};
      for (const task of tasks) {
        const key = task.organization_stage || task.status;
        stageCounts[key] = (stageCounts[key] ?? 0) + 1;
      }
      return { total: tasks.length, stageCounts };
    });
  }

  /** Identify tasks explicitly marked blocked and high-priority tasks that are overdue. */
  static identifyProjectBottlenecks(credential: string, projectId: string): Promise<string> {
    return invoke('identifyProjectBottlenecks', credential, { projectId }, false, async (context) => {
      const tasks = await taskRows(context, projectId);
      const blockers = tasks.filter((task) => task.organization_stage === 'blocked'
        || (task.status !== 'done' && task.priority === 'high' && task.due_date && Date.parse(task.due_date) < Date.now()));
      return { total: blockers.length,
        tasks: blockers.slice(0, 30).map(({ id, title, due_date, organization_stage }) => ({ id, title, due_date, organization_stage })) };
    });
  }
}
