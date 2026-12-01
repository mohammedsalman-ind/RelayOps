import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';

test('meeting approval uses the database only on the database path', async (t) => {
  process.env.SUPABASE_URL = 'https://meeting-test.example.test';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
  process.env.FLOWTASK_GRAFT_MCP_URL = '';

  const workspace = '00000000-0000-4000-8000-000000000001';
  const meeting = '00000000-0000-4000-8000-000000000002';
  const version = '00000000-0000-4000-8000-000000000003';
  const action = '00000000-0000-4000-8000-000000000004';
  const manager = '00000000-0000-4000-8000-000000000005';
  const task = { id: '00000000-0000-4000-8000-000000000006' };
  let visibility = 'team';
  let writes = 0;
  const localFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    assert.equal(url.origin, process.env.SUPABASE_URL);
    switch (url.pathname) {
      case '/auth/v1/user': return Response.json({ id: manager });
      case '/rest/v1/organization_meetings': return Response.json({ id: meeting, visibility });
      case '/rest/v1/rpc/workspace_role': return Response.json('manager');
      case '/rest/v1/rpc/workspace_approve_tasks':
        writes += 1;
        return Response.json([task]);
      default: assert.fail(`Unexpected Supabase request to ${url.pathname}`);
    }
  });

  const { default: router } = await import('../dist/routes/workspaces.js');
  const app = express();
  app.use(express.json());
  app.use('/api/workspaces', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const path = `http://127.0.0.1:${server.address().port}/api/workspaces/${workspace}/meetings/${meeting}/approve`;
  const item = { id: action, title: 'Review launch checklist', user_id: manager };
  const approve = async (query = '', items = [item]) => {
    const response = await localFetch(path + query, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-user-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, items }),
    });
    return { status: response.status, body: await response.json() };
  };

  const unconfigured = await approve('?execution=graftcode');
  assert.equal(unconfigured.status, 503);
  assert.match(unconfigured.body.error, /workspace database/i);
  assert.equal((await approve('?execution=unknown')).status, 400);
  assert.equal((await approve('?execution=graftcode', Array(11).fill(item))).status, 400);
  visibility = 'participants';
  assert.equal((await approve('?execution=graftcode')).status, 400);
  assert.equal(writes, 0);

  for (const query of ['?execution=database', '']) {
    const result = await approve(query);
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.data, [{ ...task, execution: 'database' }]);
  }
  assert.equal(writes, 2);
});
