import { z } from 'zod';
import { issueCredential } from './credential.js';
import { ReceiverError, type Context } from './database.js';

const packageName = '@graft/npm-flowtask-receivers';
type Graft = {
  GraftConfig: { host: string; stateless: boolean; module: string };
  WorkspaceService: { getMemberWorkload(credential: string, projectId: string): Promise<string> };
};
const envelope = z.object({
  ok: z.literal(true),
  data: z.array(z.object({
    user_id: z.string().uuid(), name: z.string().nullable(), role: z.string(),
    open: z.number(), overdue: z.number(), blocked: z.number(), highPriority: z.number(), completed: z.number(),
  })),
});
let configured: Promise<Graft> | undefined;

function initialize(host: string) {
  return configured ??= (async () => {
    const graft = await import(packageName) as Graft;
    if (host === 'inmemory') {
      const path = process.env.FLOWTASK_WORKLOAD_GRAFT_MODULE;
      if (!path) throw new Error('In-memory receiver path missing.');
      graft.GraftConfig.module = path;
    } else {
      const url = new URL(host);
      const local = ['localhost', '127.0.0.1', '[::1]', 'graftcode-workspace'].includes(url.hostname);
      if (url.username || url.password || url.search || url.hash
        || (url.protocol !== 'wss:' && !(local && url.protocol === 'ws:'))) throw new Error('Invalid workspace Graft host.');
    }
    graft.GraftConfig.host = host;
    // Gateway 1.5.1 returned an empty object for these Node Promise results
    // on the stateless generated path. The stateful test returned the value.
    graft.GraftConfig.stateless = false;
    return graft;
  })();
}

export async function generatedWorkload(context: Context, projectId: string, host: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const graft = await initialize(host);
    const { userId, accessToken, workspaceId } = context;
    const credential = issueCredential({ userId, accessToken, workspaceId }, 'getMemberWorkload', { projectId }, null);
    const value = await Promise.race([
      graft.WorkspaceService.getMemberWorkload(credential, projectId),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Workspace Graft timed out.')), 6500); }),
    ]);
    return envelope.parse(JSON.parse(value)).data;
  } catch {
    throw new ReceiverError('GRAFT_WORKLOAD_UNAVAILABLE');
  } finally { clearTimeout(timer); }
}
