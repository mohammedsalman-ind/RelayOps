import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AgentError, call, connectGateway, discover, operations } from '../dist/agent/gateway.js';

const mode = process.argv[2] || '--contract';
if (!['--contract', '--expect-offline', '--live-read', '--live-write', '--agent-read', '--graft-paths'].includes(mode)) {
  throw new Error('Unknown verification mode.');
}
const client = await connectGateway().catch((error) => {
  if (mode === '--expect-offline' && error instanceof AgentError && error.code === 'GATEWAY_UNAVAILABLE') return null;
  throw error;
});
if (!client) {
  console.log('PASS: The MCP client reports GATEWAY_UNAVAILABLE when the Gateway is offline.');
  process.exit(0);
}
try {
  assert.notEqual(mode, '--expect-offline', 'The Gateway was still reachable.');
  const registry = await discover(client);
  const discovered = new Set([...registry.keys()].map((name) => name.split(/[.:/]/).at(-1)));
  for (const method of operations.keys()) assert(discovered.has(method), `Gateway did not discover ${method}.`);
  console.log(`PASS: MCP announced all ${operations.size} FlowTask receiver methods.`);
  for (const [method, service] of operations) console.log(`  ${service}.${method}`);
  const tool = registry.get('getTasks');
  assert(tool, 'getTasks is required for the verification workflow.');
  const args = { projectId: '', offset: 0 };
  const response = await client.callTool({ name: tool.tool, arguments: { ...args, credential: 'invalid-verification-ticket' } }, undefined, { timeout: 8000 });
  assert.notEqual(response.isError, true, 'Gateway did not execute the receiver.');
  assert.deepEqual(JSON.parse(response.structuredContent.value), { ok: false, code: 'UNAUTHORIZED' });
  console.log('PASS: A real Gateway call reached TaskService, which rejected an invalid credential.');

  if (['--live-read', '--live-write', '--agent-read', '--graft-paths'].includes(mode)) {
    const token = process.env.FLOWTASK_VERIFY_USER_JWT;
    const userId = process.env.FLOWTASK_VERIFY_USER_ID;
    assert(token && userId, 'Set FLOWTASK_VERIFY_USER_JWT and FLOWTASK_VERIFY_USER_ID for an authorized demo account.');
    const workspaceId = process.env.FLOWTASK_VERIFY_WORKSPACE_ID || null;
    const runId = randomUUID();
    const actor = { accessToken: token, userId, workspaceId };
    const data = await call(client, actor, runId, tool, args, null);
    assert(Array.isArray(data.tasks));
    console.log(`PASS: Graftcode returned ${data.tasks.length} authorized task(s) from Supabase on the first page.`);

    if (mode === '--live-write') {
      const taskTitle = process.env.FLOWTASK_VERIFY_TASK_TITLE;
      assert(taskTitle?.trim(), 'Set FLOWTASK_VERIFY_TASK_TITLE to the exact task to create in your disposable demo scope.');
      const create = registry.get('createTask');
      const details = registry.get('getTaskDetails');
      assert(create && details);
      const mutation = randomUUID();
      const fields = { taskTitle, description: '', taskPriority: 'medium', dueDate: '',
        projectId: process.env.FLOWTASK_VERIFY_PROJECT_ID || '', assigneeId: '' };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const created = await call(client, actor, runId, create, fields, mutation);
        assert.equal(created.id, mutation, 'The task did not retain its reviewed operation ID.');
      }
      const saved = await call(client, actor, runId, details, { taskId: mutation }, null);
      assert.equal(saved.title, taskTitle.trim());
      if (workspaceId) {
        const notifications = registry.get('getNotifications');
        assert(notifications);
        const entries = await call(client, actor, runId, notifications, {}, null);
        assert.equal(entries.filter((item) => item.reference_id === mutation && item.type === 'task_assigned').length, 1);
      }
      console.log('PASS: Gateway created the task, retried the same request, and read the persisted row.');
      if (workspaceId) console.log('PASS: Supabase stored one assignment notification for the retried workspace task.');
    }

    if (mode === '--agent-read') {
      const api = new URL(process.env.FLOWTASK_VERIFY_NODE_API || 'http://127.0.0.1:4000');
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const plan = await fetch(new URL('/api/agent/plan', api), {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(125_000),
        body: JSON.stringify({ runId, workspaceId, prompt: 'Read all open tasks and overdue tasks, then summarize what is most urgent. Make no changes.' }),
      });
      assert(plan.ok, `Jerry returned HTTP ${plan.status}.`);
      assert.equal((await plan.json()).data.status, 'finished');
      const timeline = await fetch(new URL(`/api/agent/timeline/${runId}`, api), { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
      assert(timeline.ok);
      const events = (await timeline.json()).data;
      assert(new Set(events.filter((event) => event.status === 'success').map((event) => event.tool)).size >= 2,
        'Expected successful calls to at least two distinct dynamically discovered tools.');
      console.log('PASS: Jerry completed a read-only run using multiple real Graftcode tools.');
    }

    if (mode === '--graft-paths') {
      const projectId = process.env.FLOWTASK_VERIFY_PROJECT_ID;
      const host = process.env.FLOWTASK_VERIFY_GRAFT_WS_URL;
      const expected = process.env.FLOWTASK_VERIFY_WORKLOAD_MODE || 'remote';
      assert(workspaceId && projectId && host, 'Set the demo workspace ID, project ID, and generated Graft WebSocket URL.');
      const api = new URL(process.env.FLOWTASK_VERIFY_NODE_API || 'http://127.0.0.1:4000');
      const reply = await fetch(new URL('/api/agent/graft/project-progress/authorize', api), {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(8000), body: JSON.stringify({ workspaceId, projectId }),
      });
      assert(reply.ok, `Project progress authorization returned HTTP ${reply.status}.`);
      const { data: { credential } } = await reply.json();
      const { GraftConfig, WorkspaceService } = await import('@graft/npm-flowtask-receivers');
      GraftConfig.host = host;
      GraftConfig.stateless = false;
      let timer;
      try {
        const result = await Promise.race([
          WorkspaceService.getProjectProgress(credential, projectId),
          new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Graft timed out.')), 9000); }),
        ]);
        const project = JSON.parse(result);
        assert.equal(project.ok, true);
        assert.equal(project.data.project.id, projectId);
        console.log('PASS: The app-issued credential authorized a real generated WorkspaceService Graft call.');
      } finally { clearTimeout(timer); }
      const proposal = registry.get('generateWorkloadProposal');
      assert(proposal);
      const workload = await call(client, actor, runId, proposal, { projectId }, null);
      assert.equal(workload.graftExecution, expected);
      assert(Array.isArray(workload.members));
      assert(workload.members.some((member) => member.user_id === userId));
      console.log(`PASS: PlanningService read the real workspace workload through a ${expected} generated Graft.`);
    }
  }
} finally {
  await client.close().catch(() => undefined);
}
// The generated SDK can retain a WebSocket client beyond this verification run.
if (mode === '--graft-paths') process.exit(0);
