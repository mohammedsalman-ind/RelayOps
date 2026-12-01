import { createClient } from '@supabase/supabase-js';

const url = new URL(process.env.SUPABASE_URL || 'http://127.0.0.1:54321');
const { SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY, RELAYOPS_DEMO_PASSWORD } = process.env;
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Demo seeding requires local Supabase.');
if (!SUPABASE_SERVICE_KEY || !SUPABASE_ANON_KEY || (RELAYOPS_DEMO_PASSWORD?.length ?? 0) < 12) {
  throw new Error('Set local Supabase keys and RELAYOPS_DEMO_PASSWORD with at least 12 characters.');
}
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url.href, SUPABASE_SERVICE_KEY, options);
const identity = (email) => ({ email, password: RELAYOPS_DEMO_PASSWORD });
const sample = [
  { email: 'owner@relayops.demo.test', name: 'Casey Morgan' },
  { email: 'asha@relayops.demo.test', name: 'Asha Shah' },
  { email: 'ramon@relayops.demo.test', name: 'Ramon Vega' },
];
function read(result, label) {
  if (result.error) throw new Error(`${label} failed (${result.error.code ?? 'local configuration'}).`);
  return result.data;
}
const call = async (db, name, args) => read(await db.rpc(name, args), name);
const db = createClient(url.href, SUPABASE_ANON_KEY, options);
for (const user of sample) {
  const existing = await db.auth.signInWithPassword(identity(user.email));
  if (existing.error) read(await admin.auth.admin.createUser({ ...identity(user.email), email_confirm: true, user_metadata: { name: user.name } }), 'Create demo account');
}
const owner = read(await db.auth.signInWithPassword(identity(sample[0].email)), 'Sign in as demo owner').user;
const title = 'RelayOps Demo Studio';
const organizations = read(await db.from('organizations').select('id,name').eq('name', title), 'Read demo organizations');
let workspace = organizations[0]?.id;
if (!workspace) workspace = (await call(db, 'workspace_create', { settings: { name: title, description: 'Demonstration organization with fictional data.', logo_url: null } })).id;
for (const user of sample.slice(1)) {
  await call(db, 'workspace_add_member_by_email', { workspace, recipient: user.email, new_role: 'member' });
}

const projectName = 'Demo Launch';
let project = read(await db.from('organization_projects').select('id').eq('organization_id', workspace).eq('name', projectName).maybeSingle(), 'Read demo project')?.id;
if (!project) project = (await call(db, 'workspace_save_project', { workspace, project: null, input: {
  name: projectName, description: 'A sample launch project for the meeting-to-execution demo.', status: 'active',
} })).id;

const meetingTitle = 'Demo Launch Planning';
const existing = read(await db.from('organization_meetings').select('id').eq('organization_id', workspace).eq('title', meetingTitle).maybeSingle(), 'Read demo meeting');
if (!existing) {
  const members = await call(db, 'workspace_directory', { workspace });
  const meeting = await call(db, 'workspace_save_meeting', { workspace, meeting: null, input: {
    title: meetingTitle, starts_at: new Date().toISOString(), timezone: 'UTC', project_id: project,
    description: 'Demonstration transcript with fictional commitments.', agenda: 'Handoffs and release readiness',
    participants: members.map((member) => member.user_id), status: 'completed', visibility: 'team',
  } });
  await call(db, 'workspace_save_analysis', { workspace, meeting: meeting.id, expected: null, filename: null, result: null,
    source: 'Asha Shah: I will finish the launch slides by tomorrow.\nCasey Morgan: Asha Shah will also review the screenshots. She should send them to Ramon Vega by tomorrow.\nRamon Vega: I will run the final accessibility checks once the screenshots arrive.\nCasey Morgan: We agreed to include keyboard navigation in the launch checklist.',
  });
}

const task = { title: 'Prepare the demo environment', description: 'A sample task to show project progress and owner workload.',
  user_id: owner.id, project_id: project, priority: 'high', due_date: new Date(Date.now() - 86_400_000).toISOString() };
const taskExists = read(await db.from('tasks').select('id').eq('organization_id', workspace).eq('title', task.title).limit(1), 'Read demo task');
if (!taskExists.length) await call(db, 'workspace_create_task', { workspace, input: task });
console.log(`Seeded ${title}. Sign in with ${sample[0].email} and the configured demonstration password.`);
