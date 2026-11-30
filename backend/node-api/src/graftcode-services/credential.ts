import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

const claimsSchema = z.object({
  userId: z.string().uuid(),
  accessToken: z.string().min(1),
  workspaceId: z.string().uuid().nullable(),
  operation: z.string(),
  digest: z.string(),
  mutationId: z.string().uuid().nullable(),
  expires: z.number(),
});

export type Actor = Pick<z.infer<typeof claimsSchema>, 'userId' | 'accessToken' | 'workspaceId'>;
export type InvocationArgs = Record<string, unknown>;

function key() {
  const value = process.env.FLOWTASK_GRAFT_SECRET;
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw new Error('Receiver credentials are unavailable.');
  return Buffer.from(value, 'hex');
}

function digest(args: InvocationArgs) {
  const entries = Object.keys(args).sort().map((name) => [name, args[name]]);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

export function issueCredential(actor: Actor, operation: string, args: InvocationArgs, mutationId: string | null) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), nonce);
  const claims = { ...actor, operation, digest: digest(args), mutationId, expires: Date.now() + 45_000 };
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(claims), 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function verifyCredential(credential: string, operation: string, args: InvocationArgs, write: boolean) {
  if (typeof credential !== 'string' || credential.length > 12_000) throw new Error('Invalid credential.');
  const value = Buffer.from(credential, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key(), value.subarray(0, 12));
  decipher.setAuthTag(value.subarray(12, 28));
  const data = Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]);
  const claims = claimsSchema.parse(JSON.parse(data.toString('utf8')));
  if (claims.operation !== operation || claims.digest !== digest(args) || claims.expires <= Date.now()
    || (write && !claims.mutationId)) throw new Error('Invalid credential.');
  return claims;
}
