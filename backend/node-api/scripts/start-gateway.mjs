import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const contractOnly = process.argv.includes('--local-contract');
const secondary = process.argv.includes('--workspace-receiver');
if (contractOnly && secondary) throw new Error('Select either the contract check or the workspace receiver.');
const base = fileURLToPath(new URL('../', import.meta.url));
const modulePath = fileURLToPath(new URL('../graftcode-services/package.json', import.meta.url));
if (!existsSync(new URL('../graftcode-services/dist/index.js', import.meta.url))) {
  console.error('Build the FlowTask receiver with npm run build:graftcode --workspace backend/node-api.');
  process.exit(1);
}
const credentialName = 'FLOWTASK_GRAFT_SECRET';
const secret = process.env[credentialName] ?? '';
if ((!contractOnly && !secondary && !process.env.GC_PROJECT_KEY)
  || (!contractOnly && (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY
  || !/^[a-f0-9]{64}$/i.test(secret)))) {
  console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY, and a 64-hex-character FLOWTASK_GRAFT_SECRET in backend/node-api/.env.');
  if (!secondary) console.error('The publishing Gateway also requires GC_PROJECT_KEY.');
  process.exit(1);
}
const systemNames = /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|home|userprofile|localappdata|appdata|lang|node_extra_ca_certs|ssl_cert_file)$/i;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => systemNames.test(name)));
if (contractOnly) {
  // An isolated contract check never connects to Supabase or publishes receiver metadata.
  env[credentialName] = '0'.repeat(64);
} else {
  for (const name of ['GC_PROJECT_KEY', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', credentialName,
    'FLOWTASK_WORKLOAD_GRAFT_HOST', 'FLOWTASK_WORKLOAD_GRAFT_MODULE']) {
    if (secondary && name === 'GC_PROJECT_KEY') continue;
    if (process.env[name]) env[name] = process.env[name];
  }
}
const port = process.env.FLOWTASK_GRAFT_PORT || (secondary ? '8094' : '8088');
const visionPort = process.env.FLOWTASK_GRAFT_VISION_PORT || (secondary ? '8095' : '8089');
const args = [modulePath, '--port', port, '--httpPort', visionPort];
if (contractOnly || secondary) args.push('--GSMU=0');
if (secondary) args.push('--types', 'WorkspaceService');
const binary = process.env.FLOWTASK_GRAFT_GATEWAY_BIN || (process.platform === 'win32' ? 'gg.exe' : 'gg');
const child = spawn(binary, args, { cwd: base, env, stdio: 'inherit' });
child.once('error', () => {
  console.error('Could not start the Graftcode Gateway. Install it and check FLOWTASK_GRAFT_GATEWAY_BIN.');
  process.exitCode = 1;
});
child.once('exit', (code) => { process.exitCode = code ?? 1; });
