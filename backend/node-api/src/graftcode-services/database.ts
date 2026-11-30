import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { verifyCredential, type InvocationArgs } from './credential.js';

export const uuid = z.string().uuid();
export const due = z.union([z.literal(''), z.string().datetime({ offset: true })]).transform((value) => value || null);
export const priority = z.enum(['low', 'medium', 'high']);
export const stage = z.enum(['todo', 'in_progress', 'blocked', 'in_review', 'done']);
export const title = z.string().trim().min(1).max(255);

export class ReceiverError extends Error {
  constructor(readonly code: string) { super(code); }
}

export type Context = {
  db: SupabaseClient;
  userId: string;
  accessToken: string;
  workspaceId: string | null;
  workspaceRole: string | null;
  mutationId: string | null;
};

export function result<T>(query: { data: T; error: { code?: string } | null }): T {
  if (!query.error) return query.data;
  switch (query.error.code) {
    case '42501': throw new ReceiverError('FORBIDDEN');
    case 'PGRST116':
    case 'P0002': throw new ReceiverError('NOT_FOUND');
    case '23505': throw new ReceiverError('CONFLICT');
    case '22P02':
    case '23514':
    case '23503':
    case '23502': throw new ReceiverError('INVALID_ARGUMENTS');
    default: throw new ReceiverError('DATABASE_UNAVAILABLE');
  }
}

export async function invoke(
  operation: string, credential: string, args: InvocationArgs, write: boolean,
  work: (context: Context) => Promise<unknown>,
): Promise<string> {
  try {
    const url = process.env.SUPABASE_URL;
    const anon = process.env.SUPABASE_ANON_KEY;
    let claims;
    try { claims = verifyCredential(credential, operation, args, write); }
    catch { throw new ReceiverError('UNAUTHORIZED'); }
    if (!url || !anon) throw new ReceiverError('DATABASE_UNAVAILABLE');
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: ((input, init) => fetch(input, {
        ...init,
        signal: AbortSignal.any([AbortSignal.timeout(6_000), ...(init?.signal ? [init.signal] : [])]),
      })) as typeof fetch },
    };
    const db = createClient(url, anon, { ...options, accessToken: async () => claims.accessToken });
    // Supabase Auth must verify the user independently of the ticket issuer.
    const verifier = createClient(url, anon, options);
    const { data, error } = await verifier.auth.getUser(claims.accessToken);
    if (error || data.user?.id !== claims.userId) throw new ReceiverError('UNAUTHORIZED');
    const workspaceRole = claims.workspaceId ? result(await db.rpc('workspace_role', { workspace: claims.workspaceId })) : null;
    if (claims.workspaceId && !workspaceRole) throw new ReceiverError('FORBIDDEN');
    return JSON.stringify({ ok: true, data: await work({ db, ...claims, workspaceRole }) });
  } catch (error) {
    const code = error instanceof ReceiverError ? error.code
      : error instanceof z.ZodError ? 'INVALID_ARGUMENTS' : 'DATABASE_UNAVAILABLE';
    return JSON.stringify({ ok: false, code });
  }
}

export function workspace(context: Context): string {
  if (!context.workspaceId) throw new ReceiverError('WORKSPACE_REQUIRED');
  return context.workspaceId;
}

export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < 10_000; offset += 200) {
    const batch = result(await page(offset, offset + 199)) ?? [];
    rows.push(...batch);
    if (batch.length < 200) return rows;
  }
  throw new ReceiverError('SCOPE_TOO_LARGE');
}
