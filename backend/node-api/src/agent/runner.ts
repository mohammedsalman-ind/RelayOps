import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor, InvocationArgs } from '../graftcode-services/credential.js';
import { AgentError, call, connectGateway, discover, matchesTool, type Tool } from './gateway.js';
import { decide, type ConversationTurn } from './gemini.js';

type ReviewedAction = { id: string; tool: Tool; args: InvocationArgs };
type Receipt = { label: string; status: 'success' | 'failed'; detail: string; titles?: string[] };
type ApplyResult = {
  runId: string; status: 'applied' | 'partial'; summary: string; receipts: Receipt[];
  retryApprovalId?: string; projectStatus?: unknown;
};
type Proposal = {
  id: string; owner: string; workspaceId: string | null; runId: string; expiresAt: number;
  actions: ReviewedAction[]; receipts: Receipt[]; cursor: number; applying: boolean; projectId?: string;
  finished?: ApplyResult;
};
const proposals = new Map<string, Proposal>();
const proposalTtl = 10 * 60_000;
const readBudget = 10;

function parseArgs(text: string) {
  return z.record(z.unknown()).parse(JSON.parse(text));
}

function reviewArgs(tool: Tool, args: InvocationArgs, titles: Map<string, string>) {
  for (const [key, value] of Object.entries(args)) {
    if (key.endsWith('Id') && value && (typeof value !== 'string' || !titles.has(value))) throw new Error('Unobserved record ID.');
  }
  const fields = { ...args };
  if (typeof fields.itemsJson === 'string') {
    const items = z.array(z.object({
      id: z.string().uuid(), title: z.string().min(1).max(255), description: z.string().max(3000),
      assigneeId: z.string().uuid(), dueDate: z.string(), priority: z.enum(['low', 'medium', 'high']),
      projectId: z.string(),
    }).strict()).min(1).max(10).parse(JSON.parse(fields.itemsJson));
    if (!items.every((item) => titles.has(item.id) && titles.has(item.assigneeId) && (!item.projectId || titles.has(item.projectId)))) {
      throw new Error('Unobserved meeting action, assignee, or project.');
    }
    delete fields.itemsJson;
    fields.items = items.map((item) => ({ ...item, assignee: titles.get(item.assigneeId) }));
  }
  return {
    tool: tool.label, fields,
    task: typeof args.taskId === 'string' ? titles.get(args.taskId) : undefined,
    assignee: typeof args.assigneeId === 'string' ? titles.get(args.assigneeId) : undefined,
  };
}

function collectNames(value: unknown, titles: Map<string, string>, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return;
  if (Array.isArray(value)) {
    for (const entry of value) collectNames(entry, titles, depth + 1);
    return;
  }
  const row = value as Record<string, unknown>;
  const id = row.id ?? row.user_id;
  const label = row.title ?? row.name;
  if (typeof id === 'string') titles.set(id, typeof label === 'string' ? label : titles.get(id) ?? '');
  for (const key of ['projectId', 'project_id', 'organization_project_id']) {
    const project = row[key];
    if (typeof project === 'string' && !titles.has(project)) titles.set(project, '');
  }
  for (const child of Object.values(row)) collectNames(child, titles, depth + 1);
}

function limitObservation(value: unknown): unknown {
  const text = JSON.stringify(value);
  if (text.length <= 28_000) return value;
  if (Array.isArray(value)) return { truncated: true, count: value.length, records: value.slice(0, 12) };
  if (value && typeof value === 'object') {
    return { ...Object.fromEntries(Object.entries(value).map(([key, entry]) =>
      [key, Array.isArray(entry) ? entry.slice(0, 10) : entry])), truncated: true };
  }
  return text.slice(0, 28000);
}

export async function plan(actor: Actor, runId: string, prompt: string, timezone: string, conversation: ConversationTurn[]) {
  if (!/^[a-f0-9]{64}$/i.test(process.env.FLOWTASK_GRAFT_SECRET || '')) {
    throw new AgentError('CREDENTIALS_NOT_CONFIGURED', 'Configure FLOWTASK_GRAFT_SECRET on the Node API and Gateway.');
  }
  const client = await connectGateway();
  try {
    const discovered = await discover(client);
    const tools = [...discovered.values()];
    if (!tools.length) throw new AgentError('NO_RECEIVERS', 'The Gateway did not advertise FlowTask receiver methods.');
    const observations: unknown[] = [];
    const titles = new Map<string, string>();
    const deadline = AbortSignal.timeout(105_000);
    let projectId: string | undefined;
    let successfulReads = 0;
    let lastReadFailure: AgentError | undefined;
    for (let i = 0; i <= readBudget && !deadline.aborted; i += 1) {
      const finalStep = i === readBudget;
      let next;
      try { next = await decide(prompt, conversation, tools, observations, Boolean(actor.workspaceId), timezone, deadline, finalStep); }
      catch (error) {
        if (!(error instanceof AgentError) || error.code !== 'PLAN_FORMAT' || finalStep) throw error;
        observations.push({ error: 'The last action did not match the response schema. Choose a valid decision.' });
        continue;
      }
      if (next.kind === 'finish') {
        if (!successfulReads && lastReadFailure) throw lastReadFailure;
        return { status: 'finished' as const, summary: next.summary, runId };
      }
      try {
        const actions = next.actions.map((action) => {
          const tool = discovered.get(action.tool);
          const args = parseArgs(action.argumentsJson);
          if (!tool || tool.write !== (next.kind === 'propose') || !matchesTool(tool, args)) throw new Error();
          return { id: randomUUID(), tool, args };
        });
        if (next.kind === 'propose') {
          if (!successfulReads) throw new Error();
          const previews = actions.map(({ tool, args }) => reviewArgs(tool, args, titles));
          const existing = [...proposals.values()].find((item) => item.owner === actor.userId && item.applying);
          if (existing) throw new AgentError('RUN_BUSY', 'Another approved plan is currently applying.', 409);
          for (const [id, item] of proposals) {
            if (!item.applying && (item.expiresAt <= Date.now() || item.owner === actor.userId)) proposals.delete(id);
          }
          if (proposals.size >= 500) throw new AgentError('RUN_BUSY', 'The approval queue is full. Retry in a moment.', 429);
          const proposal: Proposal = {
            id: randomUUID(), owner: actor.userId, workspaceId: actor.workspaceId, runId, expiresAt: Date.now() + proposalTtl,
            projectId, actions, receipts: [], cursor: 0, applying: false,
          };
          proposals.set(proposal.id, proposal);
          return { status: 'approval_required' as const, runId, summary: next.summary,
            approval: { id: proposal.id, expiresAt: new Date(proposal.expiresAt).toISOString(), actions: previews } };
        }
        if (finalStep) break;
        const { tool, args } = actions[0];
        const output = await call(client, actor, runId, tool, args, null);
        successfulReads += 1;
        collectNames(output, titles);
        if (tool.tool === 'getProjectProgress' && typeof args.projectId === 'string') projectId = args.projectId;
        observations.push({ tool: tool.tool, result: limitObservation(output) });
      } catch (error) {
        if (error instanceof AgentError && (error.status === 503 || error.code === 'RUN_BUSY')) throw error;
        if (error instanceof AgentError) lastReadFailure = error;
        observations.push({ error: error instanceof AgentError ? error.message
          : 'Action rejected. Read the referenced IDs first and use only discovered schema fields. Writes require a valid proposal after a read.' });
      }
    }
    return { status: 'limited' as const, runId, summary: 'Jerry reached its planning limit. Narrow the request or select one project and retry.' };
  } finally { await client.close().catch(() => undefined); }
}

function recordTitles(data: unknown): string[] {
  const rows = Array.isArray(data) ? data : [data];
  return rows.flatMap((item) => item && typeof item === 'object' && typeof item.title === 'string' ? [item.title] : []);
}

export async function apply(actor: Actor, id: string): Promise<ApplyResult> {
  const proposal = proposals.get(id);
  if (!proposal || proposal.owner !== actor.userId || proposal.expiresAt <= Date.now()) {
    throw new AgentError('APPROVAL_EXPIRED', 'This approval is unavailable or expired. Request a new proposal.', 404);
  }
  if (proposal.finished) return proposal.finished;
  if (proposal.applying) throw new AgentError('RUN_BUSY', 'This approval is already being applied.', 409);
  proposal.applying = true;
  try {
    const client = await connectGateway();
    try {
      const fresh = await discover(client);
      for (; proposal.cursor < proposal.actions.length; proposal.cursor += 1) {
        const review = proposal.actions[proposal.cursor];
        const tool = fresh.get(review.tool.tool);
        if (!tool?.write || tool.service !== review.tool.service || !matchesTool(tool, review.args)) {
          proposal.receipts.push({ label: review.tool.label, status: 'failed', detail: 'The Gateway contract changed after review.' });
          break;
        }
        try {
          const data = await call(client, { ...actor, workspaceId: proposal.workspaceId },
            proposal.runId, tool, review.args, review.id);
          proposal.receipts.push({ label: tool.label, status: 'success', detail: 'Confirmed by the receiver.', titles: recordTitles(data) });
        } catch (error) {
          const detail = error instanceof AgentError ? error.message : 'The receiver did not confirm execution.';
          const retryable = error instanceof AgentError && ['GATEWAY_CALL_FAILED', 'DATABASE_UNAVAILABLE'].includes(error.code);
          const receipts = [...proposal.receipts, { label: tool.label, status: 'failed' as const, detail }];
          const result: ApplyResult = { status: 'partial', runId: proposal.runId, receipts,
            retryApprovalId: retryable ? id : undefined, summary: `${proposal.cursor} of ${proposal.actions.length} actions confirmed. ${detail}` };
          if (!retryable) proposal.finished = result;
          return result;
        }
      }
      let projectStatus: unknown;
      const progress = fresh.get('getProjectProgress');
      if (proposal.cursor === proposal.actions.length && progress && proposal.projectId) {
        try { projectStatus = await call(client, { ...actor, workspaceId: proposal.workspaceId }, proposal.runId,
          progress, { projectId: proposal.projectId }, null); } catch { /* Mutation receipts remain authoritative. */ }
      }
      proposal.finished = {
        runId: proposal.runId, receipts: proposal.receipts, projectStatus,
        status: proposal.cursor === proposal.actions.length ? 'applied' : 'partial',
        summary: `${proposal.cursor} of ${proposal.actions.length} approved actions confirmed by Graftcode.`,
      };
      return proposal.finished;
    } finally { await client.close().catch(() => undefined); }
  } finally { proposal.applying = false; }
}

export function dismiss(userId: string, id: string) {
  const proposal = proposals.get(id);
  if (proposal?.owner === userId && !proposal.applying) proposals.delete(id);
}
