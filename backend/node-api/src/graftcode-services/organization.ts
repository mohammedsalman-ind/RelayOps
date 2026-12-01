import { z } from 'zod';
import { invoke, result, title, uuid, workspace } from './database.js';

export class OrganizationService {
  /** Retrieve visible organization meetings, decisions, commitments, projects, and knowledge by search phrase. Outputs source IDs. */
  static getOrganizationMemory(credential: string, query: string): Promise<string> {
    return invoke('getOrganizationMemory', credential, { query }, false, async (context) =>
      result(await context.db.rpc('relayops_search_memory', {
        workspace: workspace(context), query: z.string().trim().max(180).parse(query), result_limit: 12,
      })));
  }
}

export class ProjectService {
  /** Create a new active project with a name and description after review. */
  static createProject(credential: string, projectName: string, description: string): Promise<string> {
    return invoke('createProject', credential, { projectName, description }, true, async (context) =>
      result(await context.db.rpc('relayops_create_once', {
        workspace: workspace(context), mutation: context.mutationId, kind: 'project',
        input: { name: z.string().trim().min(1).max(120).parse(projectName), description: z.string().max(3000).parse(description), status: 'active' },
      })));
  }
}

export class SchedulingService {
  /** Schedule a team meeting. Provide an explicit startsAt with UTC offset, IANA timezone, and comma-separated observed member IDs. */
  static createMeeting(credential: string, meetingTitle: string, startsAt: string, timezone: string, participantIdsCsv: string): Promise<string> {
    return invoke('createMeeting', credential, { meetingTitle, startsAt, timezone, participantIdsCsv }, true, async (context) => {
      const participants = z.array(uuid).max(150).parse(participantIdsCsv.split(',').map((id) => id.trim()).filter(Boolean));
      new Intl.DateTimeFormat('en', { timeZone: timezone });
      return result(await context.db.rpc('relayops_create_once', {
        workspace: workspace(context), mutation: context.mutationId, kind: 'meeting',
        input: { title: title.max(200).parse(meetingTitle), starts_at: z.string().datetime({ offset: true }).parse(startsAt), timezone,
          participants: [...new Set(participants)], description: '', agenda: '', project_id: null, status: 'scheduled', visibility: 'team' },
      }));
    });
  }
}
