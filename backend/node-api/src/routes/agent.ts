import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth.js';
import { AgentError, configuredUrl, connectGateway, discover } from '../agent/gateway.js';
import { apply, dismiss, plan } from '../agent/runner.js';
import { historyFor, integrationStats } from '../agent/telemetry.js';
import { issueCredential } from '../graftcode-services/credential.js';

const router = Router();
router.use(authMiddleware);
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const uuid = z.string().uuid();
const timezone = z.string().max(80).refine((zone) => {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; }
  catch { return false; }
});
const planBody = z.object({
  runId: uuid, prompt: z.string().trim().min(1).max(3000),
  workspaceId: uuid.nullable(), timezone: timezone.default('UTC'),
  conversation: z.array(z.object({ prompt: z.string().max(1500), summary: z.string().max(1500) })).max(3).default([]),
}).strict();
const active = new Set<string>();

const actor = (req: Request, workspaceId: string | null = null) =>
  ({ userId: req.user!.id, accessToken: req.accessToken!, workspaceId });

function endpoint(handler: (req: Request) => unknown | Promise<unknown>, exclusive = false) {
  return async (req: Request, res: Response) => {
    const userId = req.user!.id;
    if (exclusive && (active.has(userId) || active.size >= 12)) {
      res.status(429).json({ error: 'An agent run is already in progress. Retry in a moment.', code: 'RUN_BUSY' });
      return;
    }
    if (exclusive) active.add(userId);
    try { res.json({ data: await handler(req) }); }
    catch (error) {
      if (error instanceof AgentError) res.status(error.status).json({ error: error.message, code: error.code });
      else if (error instanceof z.ZodError) res.status(400).json({ error: 'Invalid agent request.', code: 'INVALID_ARGUMENTS' });
      else res.status(500).json({ error: 'Jerry could not complete the request.', code: 'AGENT_FAILED' });
    } finally {
      if (exclusive) active.delete(userId);
    }
  };
}

router.post('/plan', endpoint((req) => {
  const input = planBody.parse(req.body);
  return plan(actor(req, input.workspaceId), input.runId, input.prompt, input.timezone, input.conversation);
}, true));
router.post('/approvals/:id', endpoint((req) => apply(actor(req), uuid.parse(req.params.id)), true));
router.delete('/approvals/:id', endpoint((req) => {
  dismiss(req.user!.id, uuid.parse(req.params.id));
  return { dismissed: true };
}));
router.get('/timeline/:runId', endpoint((req) => historyFor(req.user!.id, uuid.parse(req.params.runId))));
router.post('/graft/project-progress/authorize', endpoint((req) => {
  if (process.env.FLOWTASK_GRAFT_BROWSER_ENABLED !== 'true') {
    throw new AgentError('BROWSER_GRAFT_DISABLED', 'Browser Graft access is disabled.');
  }
  const { workspaceId, projectId } = z.object({ workspaceId: uuid, projectId: uuid }).strict().parse(req.body);
  try {
    return { credential: issueCredential(actor(req, workspaceId), 'getProjectProgress', { projectId }, null) };
  } catch {
    throw new AgentError('CREDENTIALS_NOT_CONFIGURED', 'The RelayOps receiver credential secret is missing or invalid.');
  }
}));
router.get('/status', endpoint(async (req) => {
  const url = configuredUrl();
  let connection = url ? 'Unavailable' : 'Not configured';
  let checkedAt: string | null = null;
  let methods: { name: string; service: string; label: string; write: boolean }[] = [];
  if (url) {
    try {
      const client = await connectGateway();
      try {
        methods = [...(await discover(client)).values()].map(({ tool, service, label, write }) => ({ name: tool, service, label, write }));
        connection = methods.length ? 'Connected' : 'No RelayOps tools';
        checkedAt = new Date().toISOString();
      } finally { await client.close().catch(() => undefined); }
    } catch (error) {
      if (error instanceof AgentError && error.code === 'DISCOVERY_FAILED') connection = 'Discovery failed';
    }
  }
  return {
    connection, endpoint: url?.href ?? null, visionUrl: configuredUrl('FLOWTASK_GRAFT_VISION_URL')?.href ?? null,
    checkedAt, methods, stats: integrationStats(req.user!.id), timeline: historyFor(req.user!.id).slice(-50),
  };
}));

export default router;
