import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CONSENT_VERSION, DEDUPE_HOURS, RETENTION_DAYS, RULES_VERSION, SCORE_VERSION } from './config';
import { isCountry } from './countries';
import type { Db } from './db/client';
import { checkFeedUrl, normalizeStoreUrl } from './net/policy';
import { recordEvent } from './worker/queue';

export const QUOTA = { perIpHour: 10, perDomainDay: 4, leadsPerIpHour: 10 };

const ScanBody = z.strictObject({
  storeUrl: z.string().max(2048).transform((v, c) => normalizeStoreUrl(v) ?? (c.addIssue({ code: 'custom', message: 'INVALID_STORE_URL' }), z.NEVER)),
  publicFeedUrl: z.string().max(2048).transform((v, c) => {
    const r = checkFeedUrl(v.trim());
    if (r.ok) return r.url.href;
    c.addIssue({ code: 'custom', message: r.reason === 'LOOKS_PRIVATE' || r.reason === 'CREDENTIALS' ? 'PRIVATE_FEED_URL' : 'INVALID_FEED_URL' });
    return z.NEVER;
  }).optional(),
  destinationCountry: z.string().transform((v) => v.trim().toUpperCase()).refine(isCountry, 'INVALID_COUNTRY').optional(),
});
const LeadBody = z.strictObject({ email: z.email('INVALID_EMAIL').max(254), consent: z.literal(true, 'CONSENT_REQUIRED') });

const HEADERS = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
const json = (status: number, body: unknown, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { ...HEADERS, ...extra } });
const notFound = () => json(404, { error: 'REPORT_NOT_FOUND' });
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

async function body<T extends z.ZodType>(req: Request, schema: T): Promise<{ ok: true; data: z.output<T> } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 10_000) return { ok: false, res: json(413, { error: 'TOO_LARGE' }) };
    raw = JSON.parse(text);
  } catch { return { ok: false, res: json(400, { error: 'INVALID_JSON' }) }; }
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, data: r.data };
  const issue = r.error.issues[0]!;
  return { ok: false, res: json(422, { error: /^[A-Z_]+$/.test(issue.message) ? issue.message : 'INVALID_INPUT', field: issue.path.join('.') || undefined }) };
}

export interface ApiDeps { db: Db; now?: () => number; rateSecret: string; trustedProxyHops?: number }

export function createApi({ db, now = Date.now, rateSecret, trustedProxyHops = 1 }: ApiDeps) {
  /** Keyed hash that rotates daily, so quota rows never hold an address. */
  const ipKey = (req: Request) => {
    const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = chain.at(-trustedProxyHops) ?? chain[0] ?? 'unknown';
    return createHmac('sha256', rateSecret).update(`${new Date(now()).toISOString().slice(0, 10)}|${ip}`).digest('hex').slice(0, 32);
  };
  const overQuota = async (bucket: string, max: number, windowMs: number) =>
    db.tx(async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [bucket]);
      const n = Number((await q.query('SELECT count(*) AS n FROM quota_hits WHERE bucket=$1 AND at > $2', [bucket, new Date(now() - windowMs)])).rows[0].n);
      if (n >= max) return true;
      await q.query('INSERT INTO quota_hits (bucket, at) VALUES ($1,$2)', [bucket, new Date(now())]);
      return false;
    });
  const lookup = async (token: string) => {
    if (!TOKEN.test(token)) return undefined;
    const { rows } = await db.query(
      `SELECT t.token_hash, t.viewed_at, t.expiry, s.id, s.status, s.stage, s.finished_at, s.report, st.origin FROM report_tokens t JOIN scans s ON s.id=t.scan_id JOIN stores st ON st.id=s.store_id WHERE t.token_hash=$1 AND t.expiry > $2`,
      [hash(token), new Date(now())],
    );
    return rows[0];
  };

  return {
    async createScan(req: Request): Promise<Response> {
      const b = await body(req, ScanBody);
      if (!b.ok) return b.res;
      if (await overQuota(`ip:${ipKey(req)}`, QUOTA.perIpHour, 3_600_000)) return json(429, { error: 'TOO_MANY_SCANS' }, { 'retry-after': '3600' });
      const { storeUrl, publicFeedUrl, destinationCountry } = b.data;
      const origin = new URL(storeUrl).origin, domain = new URL(storeUrl).hostname.replace(/^www\./, '');
      const fingerprint = createHash('sha256').update(JSON.stringify([domain, destinationCountry ?? '', publicFeedUrl ?? '', RULES_VERSION])).digest('hex');
      const t = now(), at = new Date(t), token = randomBytes(32).toString('base64url');
      const expiry = new Date(t + RETENTION_DAYS * 86_400_000);

      const result = await db.tx(async (q): Promise<{ error?: string; retryAfter?: number }> => {
        await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`domain:${domain}`]);
        const dup = await q.query(`SELECT id FROM scans WHERE fingerprint=$1 AND created_at > $2 AND status <> 'failed' ORDER BY created_at DESC LIMIT 1`, [fingerprint, new Date(t - DEDUPE_HOURS * 3_600_000)]);
        let scanId: string | undefined = dup.rows[0]?.id;
        if (!scanId) {
          const store = (await q.query('INSERT INTO stores (origin) VALUES ($1) ON CONFLICT (origin) DO UPDATE SET origin=EXCLUDED.origin RETURNING id, retry_after_until', [origin])).rows[0];
          const until = store.retry_after_until ? new Date(store.retry_after_until).getTime() : 0;
          if (until > t) return { error: 'DOMAIN_COOLDOWN', retryAfter: Math.ceil((until - t) / 1000) };
          const recent = Number((await q.query('SELECT count(*) AS n FROM scans s JOIN stores st ON st.id=s.store_id WHERE st.origin = ANY($1) AND s.created_at > $2', [[`https://${domain}`, `https://www.${domain}`], new Date(t - 86_400_000)])).rows[0].n);
          if (recent >= QUOTA.perDomainDay) return { error: 'TOO_MANY_SCANS_FOR_STORE', retryAfter: 86_400 };
          scanId = randomUUID();
          await q.query('INSERT INTO scans (id,store_id,fingerprint,market,rules_version,score_version,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [scanId, store.id, fingerprint, destinationCountry ?? null, RULES_VERSION, SCORE_VERSION, at, expiry]);
          await q.query('INSERT INTO scan_jobs (scan_id,payload,created_at) VALUES ($1,$2,$3)', [scanId, JSON.stringify({ storeUrl, publicFeedUrl, destinationCountry }), at]);
        } else await q.query('UPDATE scans SET expires_at = GREATEST(expires_at, $2) WHERE id=$1', [scanId, expiry]);
        await q.query('INSERT INTO report_tokens (token_hash,scan_id,expiry) VALUES ($1,$2,$3)', [hash(token), scanId, expiry]);
        await recordEvent(q, 'scan_started', scanId, t);
        return {};
      });
      if (result.error) return json(429, { error: result.error }, { 'retry-after': String(result.retryAfter) });
      return json(202, { reportToken: token, statusUrl: `/api/report/${token}` });
    },

    async getReport(token: string): Promise<Response> {
      const r = await lookup(token);
      if (!r) return notFound();
      if (!r.finished_at) return json(200, { state: r.status === 'running' ? 'running' : 'queued', stage: r.stage, domain: new URL(r.origin).hostname });
      return json(200, { state: 'ready', report: r.report, expiresAt: new Date(r.expiry).toISOString() });
    },

    async markViewed(token: string): Promise<Response> {
      const r = await lookup(token);
      if (!r?.finished_at) return notFound();
      const first = await db.query('UPDATE report_tokens SET viewed_at=$2 WHERE token_hash=$1 AND viewed_at IS NULL RETURNING 1 AS ok', [r.token_hash, new Date(now())]);
      if (first.rows.length) await recordEvent(db, 'report_viewed', r.id, now());
      return new Response(null, { status: 204, headers: HEADERS });
    },

    async createLead(token: string, req: Request): Promise<Response> {
      const r = await lookup(token);
      if (!r) return notFound();
      const b = await body(req, LeadBody);
      if (!b.ok) return b.res;
      if (await overQuota(`lead:${ipKey(req)}`, QUOTA.leadsPerIpHour, 3_600_000)) return json(429, { error: 'TOO_MANY_REQUESTS' }, { 'retry-after': '3600' });
      const added = await db.query('INSERT INTO leads (scan_id,token_hash,email,consent_at,consent_version) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (token_hash,email) DO NOTHING RETURNING id', [r.id, r.token_hash, b.data.email, new Date(now()), CONSENT_VERSION]);
      if (added.rows.length) await recordEvent(db, 'help_requested', r.id, now());
      return json(201, { saved: true });
    },

    /** Removes this link and its lead. The scan itself goes once no other link uses it. */
    async deleteReport(token: string): Promise<Response> {
      const r = await lookup(token);
      if (!r) return notFound();
      await db.tx(async (q) => {
        await q.query('SELECT 1 FROM scans WHERE id=$1 FOR UPDATE', [r.id]);
        await q.query('DELETE FROM leads WHERE token_hash=$1', [r.token_hash]);
        await q.query('DELETE FROM report_tokens WHERE token_hash=$1', [r.token_hash]);
        await q.query('DELETE FROM scans WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM report_tokens WHERE scan_id=$1)', [r.id]);
      });
      return new Response(null, { status: 204, headers: HEADERS });
    },
  };
}
