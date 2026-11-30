import { z } from 'zod';
import { allRows, due, invoke, priority, ReceiverError, result, stage, title, uuid, type Context } from './database.js';

const fields = 'id,user_id,title,description,priority,due_date,status,organization_stage,organization_project_id,organization_meeting_id,organization_action_key,created_at,completed_at';
const pageSize = 30;

function taskQuery(context: Context, projectId = '') {
  let query = context.db.from('tasks').select(`${fields},team_meeting:organization_meetings(id)`);
  query = context.workspaceId
    ? query.eq('organization_id', context.workspaceId).eq('team_meeting.visibility', 'team')
      .or('organization_meeting_id.is.null,team_meeting.not.is.null')
    : query.is('organization_id', null).eq('user_id', context.userId);
  if (projectId) {
    if (!context.workspaceId) throw new ReceiverError('WORKSPACE_REQUIRED');
    query = query.eq('organization_project_id', uuid.parse(projectId));
  }
  return query;
}

export async function taskRows(context: Context, projectId = '') {
  return allRows((from, to) => taskQuery(context, projectId).order('id').range(from, to));
}

async function taskPage(context: Context, projectId: string, offsetValue: number, filter = '') {
  const offset = z.number().int().min(0).max(9999).parse(offsetValue);
  let query = taskQuery(context, projectId);
  if (filter === 'overdue') query = query.neq('status', 'done').lt('due_date', new Date().toISOString());
  if (filter === 'high') query = query.neq('status', 'done').eq('priority', 'high');
  if (filter === 'blocked') query = query.eq('organization_stage', 'blocked');
  const items = result(await query.order('due_date', { ascending: true, nullsFirst: false })
    .order('id').range(offset, offset + pageSize)) ?? [];
  return { tasks: items.slice(0, pageSize), nextOffset: items.length > pageSize ? offset + pageSize : null };
}

function single(value: unknown) {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row) throw new ReceiverError('NOT_FOUND');
  return row;
}

async function changeTask(context: Context, taskId: string, changes: { stage?: string; due_date?: string | null; user_id?: string }) {
  const id = uuid.parse(taskId);
  if (context.workspaceId) {
    single(result(await taskQuery(context).eq('id', id).single()));
    return single(result(await context.db.rpc('workspace_update_task', { workspace: context.workspaceId, task: id, changes })));
  }
  if (changes.user_id || (changes.stage && !['todo', 'in_progress', 'done'].includes(changes.stage))) {
    throw new ReceiverError('WORKSPACE_REQUIRED');
  }
  if (changes.stage === 'done') {
    const existing = result(await taskQuery(context).eq('id', id).single());
    if (existing?.status === 'done' && existing.completed_at) return existing;
  }
  const update = {
    ...(changes.stage ? { status: changes.stage, completed_at: changes.stage === 'done' ? new Date().toISOString() : null } : {}),
    ...('due_date' in changes ? { due_date: changes.due_date } : {}),
  };
  return single(result(await context.db.from('tasks').update(update).eq('id', id)
    .eq('user_id', context.userId).is('organization_id', null).select(fields).single()));
}

export class TaskService {
  /** List tasks. projectId is empty for all projects in this scope. Start offset at 0 and follow nextOffset. */
  static getTasks(credential: string, projectId: string, offset: number): Promise<string> {
    return invoke('getTasks', credential, { projectId, offset }, false, (context) => taskPage(context, projectId, offset));
  }

  /** Get the current details of one visible task by taskId. */
  static getTaskDetails(credential: string, taskId: string): Promise<string> {
    return invoke('getTaskDetails', credential, { taskId }, false, async (context) =>
      single(result(await taskQuery(context).eq('id', uuid.parse(taskId)).single())));
  }

  /** List unfinished tasks past their deadline. Use an empty projectId and offset 0 to start. */
  static getOverdueTasks(credential: string, projectId: string, offset: number): Promise<string> {
    return invoke('getOverdueTasks', credential, { projectId, offset }, false, (context) => taskPage(context, projectId, offset, 'overdue'));
  }

  /** List unfinished high-priority tasks. Use an empty projectId and offset 0 to start. */
  static getHighPriorityTasks(credential: string, projectId: string, offset: number): Promise<string> {
    return invoke('getHighPriorityTasks', credential, { projectId, offset }, false, (context) => taskPage(context, projectId, offset, 'high'));
  }

  /** List workspace tasks in the blocked stage. Use an empty projectId and offset 0 to start. */
  static getBlockedTasks(credential: string, projectId: string, offset: number): Promise<string> {
    return invoke('getBlockedTasks', credential, { projectId, offset }, false, (context) => taskPage(context, projectId, offset, 'blocked'));
  }

  /** Create one task. dueDate is ISO 8601 with offset or empty. priority is low, medium, or high. For personal tasks use empty projectId and assigneeId. */
  static createTask(credential: string, taskTitle: string, description: string, taskPriority: string,
    dueDate: string, projectId: string, assigneeId: string): Promise<string> {
    return invoke('createTask', credential, { taskTitle, description, taskPriority, dueDate, projectId, assigneeId }, true, async (context) => {
      const fieldsToInsert = {
        title: title.parse(taskTitle), description: z.string().max(3000).parse(description),
        priority: priority.parse(taskPriority), due_date: due.parse(dueDate),
      };
      if (context.workspaceId) {
        return single(result(await context.db.rpc('workspace_create_task_once', { workspace: context.workspaceId,
          request_id: context.mutationId, input: {
          ...fieldsToInsert, project_id: projectId ? uuid.parse(projectId) : null,
          user_id: assigneeId ? uuid.parse(assigneeId) : context.userId,
        } })));
      }
      if (projectId || assigneeId) throw new ReceiverError('WORKSPACE_REQUIRED');
      const inserted = await context.db.from('tasks').insert({
        ...fieldsToInsert, id: context.mutationId, user_id: context.userId, context: 'personal',
      }).select(fields).single();
      if (inserted.error?.code === '23505') {
        return single(result(await taskQuery(context).eq('id', context.mutationId!).single()));
      }
      return single(result(inserted));
    });
  }

  /** Change the stage of a task: todo, in_progress, blocked, in_review, or done. */
  static updateTask(credential: string, taskId: string, taskStage: string): Promise<string> {
    return invoke('updateTask', credential, { taskId, taskStage }, true, (context) =>
      changeTask(context, taskId, { stage: stage.parse(taskStage) }));
  }

  /** Mark a task complete by ID. */
  static completeTask(credential: string, taskId: string): Promise<string> {
    return invoke('completeTask', credential, { taskId }, true, (context) => changeTask(context, taskId, { stage: 'done' }));
  }

  /** Change a task deadline to an ISO 8601 timestamp with offset. Empty clears the deadline. */
  static rescheduleTask(credential: string, taskId: string, dueDate: string): Promise<string> {
    return invoke('rescheduleTask', credential, { taskId, dueDate }, true, (context) =>
      changeTask(context, taskId, { due_date: due.parse(dueDate) }));
  }

  /** Assign a workspace task to a current member by assigneeId. The workspace sends an in-app notification. */
  static assignTask(credential: string, taskId: string, assigneeId: string): Promise<string> {
    return invoke('assignTask', credential, { taskId, assigneeId }, true, (context) =>
      changeTask(context, taskId, { user_id: uuid.parse(assigneeId) }));
  }
}
