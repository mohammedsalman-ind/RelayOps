import { z } from 'zod';
import { due, invoke, priority, ReceiverError, result, title, uuid, workspace, type Context } from './database.js';

const meetingFields = 'id,title,starts_at,timezone,project_id,status,analysis_version';

function visibleMeetings(context: Context) {
  return context.db.from('organization_meetings').select(meetingFields)
    .eq('organization_id', workspace(context)).eq('visibility', 'team');
}

function analysis(context: Context, id: string) {
  return context.db.from('organization_meetings')
    .select('id,project_id,analysis_version,items:analysis->action_items,decisions:analysis->decisions')
    .eq('organization_id', workspace(context)).eq('visibility', 'team').eq('id', uuid.parse(id)).single();
}

const actionItem = z.object({
  id: uuid, title, description: z.string().max(3000), assigneeId: uuid,
  dueDate: due, priority, projectId: z.union([z.literal(''), uuid]),
}).strict();

export class MeetingService {
  /** Retrieve the most recent non-cancelled, team-visible workspace meeting that has started. */
  static getLatestMeeting(credential: string): Promise<string> {
    return invoke('getLatestMeeting', credential, {}, false, async (context) =>
      result(await visibleMeetings(context).neq('status', 'cancelled').lte('starts_at', new Date().toISOString())
        .order('starts_at', { ascending: false }).order('id').limit(1).maybeSingle()));
  }

  /** Get metadata for a team-visible workspace meeting without its transcript. */
  static getMeetingDetails(credential: string, meetingId: string): Promise<string> {
    return invoke('getMeetingDetails', credential, { meetingId }, false, async (context) =>
      result(await visibleMeetings(context).eq('id', uuid.parse(meetingId)).single()));
  }

  /** Get analyzed action items, suggested assignees, and already-linked tasks without transcript excerpts. */
  static getMeetingActionItems(credential: string, meetingId: string): Promise<string> {
    return invoke('getMeetingActionItems', credential, { meetingId }, false, async (context) => {
      const meeting = result(await analysis(context, meetingId));
      if (!meeting) throw new ReceiverError('NOT_FOUND');
      const draft = z.array(z.object({
        id: uuid, title, description: z.string(), assignee_id: uuid.nullable(), suggested_due_day: z.string().nullable(),
        priority: priority.nullable(), suggested_project_id: uuid.nullable(),
      })).parse(meeting.items ?? []);
      const tasks = result(await context.db.from('tasks').select('id,title,organization_action_key')
        .eq('organization_id', workspace(context)).eq('organization_meeting_id', meetingId)) ?? [];
      return { analysisVersion: meeting.analysis_version, projectId: meeting.project_id, items: draft, linkedTasks: tasks };
    });
  }

  /** Return decision summaries for a team-visible meeting, without transcript evidence. */
  static getMeetingDecisions(credential: string, meetingId: string): Promise<string> {
    return invoke('getMeetingDecisions', credential, { meetingId }, false, async (context) => {
      const meeting = result(await analysis(context, meetingId));
      if (!meeting) throw new ReceiverError('NOT_FOUND');
      return z.array(z.object({ text: z.string() })).parse(meeting.decisions ?? []);
    });
  }

  /** Create approved meeting tasks in one transaction. itemsJson is a JSON array with id, title, description, assigneeId, dueDate, priority, and projectId. Use empty strings for absent dueDate and projectId. */
  static createTasksFromApprovedActionItems(credential: string, meetingId: string, analysisVersion: string, itemsJson: string): Promise<string> {
    return invoke('createTasksFromApprovedActionItems', credential, { meetingId, analysisVersion, itemsJson }, true, async (context) => {
      if (itemsJson.length > 35_000) throw new ReceiverError('INVALID_ARGUMENTS');
      let raw: unknown;
      try { raw = JSON.parse(itemsJson); } catch { throw new ReceiverError('INVALID_ARGUMENTS'); }
      const items = z.array(actionItem).min(1).max(10).parse(raw);
      if (new Set(items.map((item) => item.id)).size !== items.length) throw new ReceiverError('INVALID_ARGUMENTS');
      const rows = result(await context.db.rpc('workspace_approve_team_tasks', {
        workspace: workspace(context), meeting: uuid.parse(meetingId), version: uuid.parse(analysisVersion),
        items: items.map((item) => ({
          id: item.id, title: item.title, description: item.description, user_id: item.assigneeId,
          due_date: item.dueDate, priority: item.priority, project_id: item.projectId || null,
        })),
      })) ?? [];
      return rows.map(({ id, title, user_id, due_date, organization_action_key }: {
        id: string; title: string; user_id: string; due_date: string; organization_action_key: string;
      }) => ({ id, title, user_id, due_date, organization_action_key }));
    });
  }
}
