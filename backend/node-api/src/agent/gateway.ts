import { performance } from 'node:perf_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Ajv } from 'ajv';
import * as receivers from '../graftcode-services/index.js';
import { issueCredential, type Actor, type InvocationArgs } from '../graftcode-services/credential.js';
import { recordInvocation } from './telemetry.js';

export class AgentError extends Error {
  constructor(readonly code: string, message: string, readonly status = 503) { super(message); }
}

export type Tool = {
  tool: string;
  service: string;
  label: string;
  description: string;
  schema: Record<string, unknown>;
  write: boolean;
};

const operationName = /^(get|create|update|complete|reschedule|assign|detect|generate|identify|mark|notify)[A-Z]\w*$/;
export const operations = new Map(Object.entries(receivers).flatMap(([service, receiver]) =>
  Object.getOwnPropertyNames(receiver).filter((name) => operationName.test(name)).map((name) => [name, service] as const)));
const validators = new WeakMap<Tool, (args: InvocationArgs) => boolean>();
const callOptions = { timeout: 10_000 };

export function configuredUrl(name = 'FLOWTASK_GRAFT_MCP_URL') {
  const value = process.env[name];
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    const loopback = ['localhost', '127.0.0.1', '[::1]', 'graftcode-gateway'].includes(url.hostname);
    return url.protocol === 'https:' || (loopback && url.protocol === 'http:') ? url : null;
  } catch { return null; }
}

export async function connectGateway() {
  const url = configuredUrl();
  if (!url) throw new AgentError('GATEWAY_NOT_CONFIGURED', 'The Graftcode MCP endpoint is missing or invalid.');
  const client = new Client({ name: 'FlowTask-Jerry', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { redirect: 'error' } });
  try { await client.connect(transport, { timeout: 6000 }); }
  catch {
    await client.close().catch(() => undefined);
    throw new AgentError('GATEWAY_UNAVAILABLE', 'Could not connect to Graftcode Gateway. Check its status and retry.');
  }
  return client;
}

export async function discover(client: Client) {
  const tools = new Map<string, Tool>();
  const ajv = new Ajv({ strict: false });
  let cursor: string | undefined;
  try {
    for (let page = 0; page < 8; page += 1) {
      const response = await client.listTools(cursor ? { cursor } : undefined, { timeout: 6000 });
      for (const item of response.tools) {
        const operation = item.name.split(/[.:/]/).at(-1)!;
        if (!operationName.test(operation) || !item.inputSchema.properties?.credential
          || !item.inputSchema.required?.includes('credential')) continue;
        const service = operations.get(operation) ?? 'Discovered receiver';
        const { credential: _credential, ...properties } = item.inputSchema.properties;
        const required = (item.inputSchema.required ?? []).filter((name) => name !== 'credential');
        const schema = { ...item.inputSchema, properties, required, additionalProperties: false };
        const tool: Tool = {
          tool: item.name, service, label: item.title || operation.replace(/([a-z])([A-Z])/g, '$1 $2'),
          description: item.description || operation, schema,
          write: !/^(get|detect|identify|generate)[A-Z]/.test(operation),
        };
        validators.set(tool, (args) => ajv.validate(schema, args) === true);
        tools.set(item.name, tool);
      }
      cursor = response.nextCursor;
      if (!cursor) return tools;
    }
    throw new Error('Tools pagination limit');
  } catch {
    throw new AgentError('DISCOVERY_FAILED', 'Graftcode is reachable but MCP tool discovery failed. Retry after checking the Gateway.');
  }
}

export function matchesTool(tool: Tool, args: InvocationArgs) {
  try {
    return Object.keys(args).length <= 16 && JSON.stringify(args).length <= 40_000
      && Object.values(args).every((value) => typeof value === 'string' || typeof value === 'number')
      && validators.get(tool)?.(args) === true;
  } catch { return false; }
}

const resultMessages: Record<string, string> = {
  UNAUTHORIZED: 'The receiver could not verify your session. Sign in again.',
  FORBIDDEN: 'You do not have permission to perform this workspace operation.',
  WORKSPACE_REQUIRED: 'Select an organization workspace for this operation.',
  NOT_FOUND: 'The item was not found in your current scope.',
  INVALID_ARGUMENTS: 'The receiver rejected one or more arguments.',
  CONFLICT: 'The record or meeting analysis changed. Create a new proposal.',
  DATABASE_UNAVAILABLE: 'The receiver could not reach the configured Supabase data.',
  GRAFT_WORKLOAD_UNAVAILABLE: 'The generated Graft could not read workspace workload. Check the WorkspaceService Gateway.',
  SCOPE_TOO_LARGE: 'The result exceeds the receiver limit. Select a smaller scope.',
};

export async function call(client: Client, actor: Actor, runId: string, tool: Tool, args: InvocationArgs, mutationId: string | null) {
  const started = performance.now();
  let status = 'GATEWAY_CALL_FAILED';
  let dispatched = false;
  let generated: 'remote' | 'inmemory' | undefined;
  try {
    if (!matchesTool(tool, args)) {
      status = 'INVALID_ARGUMENTS';
      throw new AgentError(status, resultMessages[status], 400);
    }
    const operation = tool.tool.split(/[.:/]/).at(-1)!;
    let credential;
    try { credential = issueCredential(actor, operation, args, mutationId); }
    catch {
      status = 'CREDENTIALS_NOT_CONFIGURED';
      throw new AgentError(status, 'The FlowTask receiver credential secret is missing or invalid.');
    }
    dispatched = true;
    const response = await client.callTool({ name: tool.tool, arguments: { ...args, credential } }, undefined, callOptions);
    if (response.isError) throw new Error('MCP tool failure');
    const content = response.structuredContent;
    const value = content && typeof content === 'object' && 'value' in content ? content.value : undefined;
    if (typeof value !== 'string') throw new Error('Unexpected receiver output');
    const result = JSON.parse(value) as { ok: boolean; code?: string; data?: unknown };
    if (result.ok === true && 'data' in result) {
      status = 'OK';
      if (operation === 'generateWorkloadProposal' && result.data && typeof result.data === 'object'
        && 'graftExecution' in result.data) {
        const mode = result.data.graftExecution;
        if (mode === 'remote' || mode === 'inmemory') generated = mode;
      }
      return result.data;
    }
    if (result.ok === false && result.code && Object.hasOwn(resultMessages, result.code)) {
      status = result.code;
      throw new AgentError(status, resultMessages[status],
        ['DATABASE_UNAVAILABLE', 'GRAFT_WORKLOAD_UNAVAILABLE'].includes(status) ? 503 : 422);
    }
    throw new Error('Unexpected receiver output');
  } catch (error) {
    if (error instanceof AgentError) throw error;
    throw new AgentError(status, 'The Graftcode call could not be confirmed. Check the Gateway connection and retry.');
  } finally {
    if (dispatched) recordInvocation(actor.userId, runId, { tool: tool.tool, service: tool.service, label: tool.label },
      args, started, status, generated);
  }
}
