import { randomBytes } from 'node:crypto';
import { createApi } from './api';
import { getDb } from './db/client';

const fallbackSecret = randomBytes(32).toString('hex');
export const api = () => createApi({ db: getDb(), rateSecret: process.env.RATE_SECRET ?? fallbackSecret, trustedProxyHops: Number(process.env.TRUSTED_PROXY_HOPS ?? 1) || 1 });

/** Errors are logged by name only: messages may quote tokens, emails or feed URLs. */
export async function guarded(run: () => Promise<Response>): Promise<Response> {
  try { return await run(); } catch (e) {
    console.error(`api error: ${e instanceof Error ? e.name : 'unknown'}`);
    return Response.json({ error: 'INTERNAL_ERROR' }, { status: 500, headers: { 'cache-control': 'no-store' } });
  }
}
