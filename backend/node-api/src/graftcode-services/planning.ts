import { z } from 'zod';
import { dateWindow } from './analytics.js';
import { invoke, ReceiverError, result, uuid, workspace, type Context } from './database.js';
import { taskRows } from './tasks.js';
import { workload } from './workspaces.js';
import { generatedWorkload } from './generated-workload.js';

async function schedule(context: Context, projectId: string, start: string, end: string) {
  const { from, to } = dateWindow(start, end, 7);
  const own = (await taskRows(context, projectId)).filter((task) => task.user_id === context.userId && task.status !== 'done');
  const milestones = own.flatMap((task) => task.due_date && Date.parse(task.due_date) >= from && Date.parse(task.due_date) < to
    ? [{ time: task.due_date, kind: 'task_deadline', id: task.id }] : []);
  if (context.workspaceId) {
    const meetings = result(await context.db.from('organization_meetings').select('id,starts_at')
      .eq('organization_id', context.workspaceId).eq('visibility', 'team').neq('status', 'cancelled')
      .contains('participants', [context.userId]).gte('starts_at', start).lt('starts_at', end).order('starts_at').limit(250)) ?? [];
    milestones.push(...meetings.map((meeting) => ({ time: meeting.starts_at, kind: 'meeting_start', id: meeting.id })));
  }
  return { from, to, own, milestones };
}

function slots({ from, to, milestones }: Awaited<ReturnType<typeof schedule>>, minutes: number) {
  const duration = z.number().int().min(15).max(120).parse(minutes) * 60_000;
  const ordered = milestones.map((item) => Date.parse(item.time)).sort((a, b) => a - b);
  const available = [];
  let index = 0;
  for (let start = from; start + duration <= to && available.length < 40; start += duration) {
    while (index < ordered.length && ordered[index] < start) index += 1;
    if (index >= ordered.length || ordered[index] >= start + duration) {
      available.push({ start: new Date(start).toISOString(), end: new Date(start + duration).toISOString() });
    }
  }
  return available;
}

const slotCaveat = 'Candidate blocks exclude recorded deadline and meeting-start markers; event durations and external calendars are unavailable.';

export class PlanningService {
  /** Match grounded meeting action items to live member workload and deadline risks. Returns recommendations only. */
  static getMeetingExecutionPlan(credential: string, meetingId: string): Promise<string> {
    return invoke('getMeetingExecutionPlan', credential, { meetingId }, false, async (context) => {
      const meeting = result(await context.db.from('organization_meetings')
        .select('id,items:analysis->action_items').eq('organization_id', workspace(context))
        .eq('visibility', 'team').eq('id', uuid.parse(meetingId)).single());
      if (!meeting) throw new ReceiverError('NOT_FOUND');
      const items = z.array(z.object({ id: uuid, title: z.string(), assignee_id: uuid.nullable(),
        suggested_due_day: z.string().nullable() })).max(40).parse(meeting.items ?? []);
      const members = await workload(context, '');
      const membersById = new Map(members.map((member) => [member.user_id, member]));
      return items.map((item) => ({ ...item, open: item.assignee_id ? membersById.get(item.assignee_id)?.open ?? null : null,
        overdue: item.assignee_id ? membersById.get(item.assignee_id)?.overdue ?? null : null }));
    });
  }

  /** Find overlaps where the signed-in user has multiple task deadlines or workspace meeting starts at the same instant. */
  static detectScheduleConflicts(credential: string, projectId: string, start: string, end: string): Promise<string> {
    return invoke('detectScheduleConflicts', credential, { projectId, start, end }, false, async (context) => {
      const { milestones } = await schedule(context, projectId, start, end);
      const grouped = new Map<number, typeof milestones>();
      for (const item of milestones) {
        const time = Date.parse(item.time);
        grouped.set(time, [...(grouped.get(time) ?? []), item]);
      }
      return [...grouped.values()].filter((items) => items.length > 1);
    });
  }

  /** Find candidate blocks of the requested minutes within a user-supplied ISO timestamp window. */
  static getAvailableTimeSlots(credential: string, projectId: string, start: string, end: string, minutes: number): Promise<string> {
    return invoke('getAvailableTimeSlots', credential, { projectId, start, end, minutes }, false, async (context) =>
      ({ slots: slots(await schedule(context, projectId, start, end), minutes), caveat: slotCaveat }));
  }

  /** Propose focus blocks for the signed-in user's unfinished tasks within an explicit start and end window. */
  static generateScheduleProposal(credential: string, projectId: string, start: string, end: string, minutes: number): Promise<string> {
    return invoke('generateScheduleProposal', credential, { projectId, start, end, minutes }, false, async (context) => {
      const planned = await schedule(context, projectId, start, end);
      const available = slots(planned, minutes);
      const priorityOrder = ['high', 'medium', 'low'];
      const byDeadline = (value: string | null) => value ? Date.parse(value) : Infinity;
      const sorted = planned.own.sort((a, b) => {
        const deadlineOrder = byDeadline(a.due_date) - byDeadline(b.due_date);
        return deadlineOrder || priorityOrder.indexOf(a.priority) - priorityOrder.indexOf(b.priority);
      });
      const assignments = sorted.slice(0, available.length).map((task, index) =>
        ({ taskId: task.id, title: task.title, ...available[index], dueDate: task.due_date }));
      return { assignments, remainingTasks: sorted.length - assignments.length, caveat: slotCaveat };
    });
  }

  /** Identify unfinished tasks whose deadline is absent, passed, or later than the proposed cutoff. */
  static identifyDeadlineRisks(credential: string, projectId: string, cutoff: string): Promise<string> {
    return invoke('identifyDeadlineRisks', credential, { projectId, cutoff }, false, async (context) => {
      const deadline = Date.parse(z.string().datetime({ offset: true }).parse(cutoff));
      const now = Date.now();
      const tasks = await taskRows(context, projectId);
      const risks = tasks.filter((task) => task.status !== 'done').flatMap((task) => {
        const at = task.due_date ? Date.parse(task.due_date) : null;
        const risk = at === null ? 'unscheduled' : at < now ? 'overdue' : at > deadline ? 'after_cutoff'
          : task.organization_stage === 'blocked' ? 'blocked' : null;
        return risk ? [{ id: task.id, title: task.title, priority: task.priority, dueDate: task.due_date, risk }] : [];
      });
      return { total: risks.length, risks: risks.slice(0, 40) };
    });
  }

  /** Identify possible workload relief using visible task counts, without inferring skills or capacity. */
  static generateWorkloadProposal(credential: string, projectId: string): Promise<string> {
    return invoke('generateWorkloadProposal', credential, { projectId }, false, async (context) => {
      const host = process.env.FLOWTASK_WORKLOAD_GRAFT_HOST;
      const members = (host ? await generatedWorkload(context, projectId, host) : await workload(context, projectId))
        .sort((a, b) => a.open - b.open);
      const from = members.at(-1), to = members[0];
      return { members, graftExecution: host === 'inmemory' ? 'inmemory' : host ? 'remote' : null,
        candidate: from && to && from.open - to.open >= 2
        ? { from: from.user_id, to: to.user_id, reason: 'The candidate has fewer open tasks in the selected scope.' } : null };
    });
  }
}
