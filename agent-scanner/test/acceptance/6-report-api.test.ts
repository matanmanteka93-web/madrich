import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createApi } from '@/api';
import type { Db } from '@/db/client';
import { claimJob, processNext, purgeExpired } from '@/worker/queue';
import { freshDb } from '../fixtures/db';
import { FakeClock, FakeRenderer, FixtureTransport, type Reply } from '../fixtures/harness';
import { merchantFeed, mugRendered, SHOP, shopifyStore, shopRoutes, teePage } from '../fixtures/stores';

let db: Db, clock: FakeClock, api: ReturnType<typeof createApi>;
const logs: string[] = [];
for (const m of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a) => { logs.push(a.map(String).join(' ')); });
beforeEach(async () => { db = await freshDb(); clock = new FakeClock(); api = createApi({ db, now: () => clock.now(), rateSecret: 's' }); logs.length = 0; });
afterEach(async () => { await db.close(); });
afterAll(() => vi.restoreAllMocks());

const post = (body: unknown, ip = '203.0.113.9') => api.createScan(new Request('https://app.example.com/api/scans', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }));
const start = async (body: object = {}, ip?: string) => { const r = await post({ storeUrl: SHOP, ...body }, ip); return { status: r.status, ...(await r.json()) } as any; };
const work = (routes: Record<string, Reply> = shopifyStore(), id = 'w1') => { const transport = new FixtureTransport(routes, clock); return processNext(db, { workerId: id, clock, transport, renderer: new FakeRenderer({ [`${SHOP}/products/mug`]: mugRendered }) }).then((did) => ({ did, transport })); };
const get = async (token: string) => { const r = await api.getReport(token); return { http: r.status, headers: r.headers, ...(await r.json()) } as any; };
const lead = (token: string, body: unknown) => api.createLead(token, new Request('https://app.example.com/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const count = async (t: string) => Number((await db.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n);

test('scan, poll and read a report without giving an email', async () => {
  const s = await start();
  expect(s.status).toBe(202);
  expect(Buffer.from(s.reportToken, 'base64url').length).toBeGreaterThanOrEqual(16);
  expect(s.statusUrl).toBe(`/api/report/${s.reportToken}`);
  expect(await get(s.reportToken)).toMatchObject({ http: 200, state: 'queued' });
  await work();
  const r = await get(s.reportToken);
  expect(r).toMatchObject({ state: 'ready' });
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(r.headers.get('x-robots-tag')).toContain('noindex');
  expect(r.headers.get('referrer-policy')).toBe('no-referrer');
  const rep = r.report;
  expect(rep).toMatchObject({ domain: 'shop.example.com', platform: { name: 'shopify', detection: 'confirmed' }, market: 'US', scoreVersion: 1, counts: { pdpInspected: 3, offersSampled: 4 } });
  expect(rep.categories).toHaveLength(7);
  expect(rep.fixes.length).toBeGreaterThan(0);
  expect(rep.fixes.length).toBeLessThanOrEqual(3);
  expect(rep.fixes[0]).toMatchObject({ affected: expect.any(Number), applicable: expect.any(Number), points: expect.any(Number), how: expect.any(String), retest: expect.any(String) });
  expect((rep.score === null) === (rep.insufficientReason !== null)).toBe(true);
  expect(rep.weights.C1).toBe(11);
  expect(rep.gaps.map((g: any) => g.ruleId)).toContain('F1');
  const labels = new Set(rep.categories.flatMap((c: any) => c.checks.map((k: any) => k.status)));
  for (const l of labels) expect(['PASSED', 'NEEDS FIX', 'NOT VERIFIED', 'NOT APPLICABLE']).toContain(l);
  expect(await count('leads')).toBe(0);
});

test('every reason code a fixture scan can emit has deterministic copy', async () => {
  const s = await start({ publicFeedUrl: 'https://feeds.example.net/g.xml' });
  await work({ ...shopifyStore(), 'https://feeds.example.net/robots.txt': { status: 404 }, 'https://feeds.example.net/g.xml': merchantFeed([]) });
  const { report } = await get(s.reportToken);
  for (const c of report.categories) for (const k of c.checks) for (const e of k.evidence) expect(e.message, e.reasonCode).not.toBe('');
});

test('the report never carries raw HTML, tokens, live handoff links or feed queries', async () => {
  const s = await start({ publicFeedUrl: 'https://feeds.example.net/g.xml?store=alpha-7731' });
  await work({ ...shopifyStore(), 'https://feeds.example.net/robots.txt': { status: 404 }, 'https://feeds.example.net/g.xml?store=alpha-7731': { status: 403 } });
  const text = JSON.stringify((await get(s.reportToken)).report);
  expect(text).not.toMatch(/alpha-7731|<html|<script|\/buy\/\d|checkout-link\/\?products=\d/);
  expect(text).not.toContain(s.reportToken);
  const dump = JSON.stringify((await db.query('SELECT * FROM report_tokens')).rows) + JSON.stringify((await db.query('SELECT * FROM scan_jobs')).rows) + JSON.stringify((await db.query('SELECT * FROM events')).rows);
  expect(dump).not.toContain(s.reportToken);
  expect(dump).not.toContain('alpha-7731');
  expect(logs.join('\n')).not.toMatch(new RegExp(`${s.reportToken}|alpha-7731`));
});

test('consent unchecked creates no lead; checked creates exactly one and sends nothing', async () => {
  const s = await start(); await work();
  expect((await lead(s.reportToken, { email: 'owner@shop.example.com', consent: false })).status).toBe(422);
  expect((await lead(s.reportToken, { email: 'owner@shop.example.com' })).status).toBe(422);
  expect((await lead(s.reportToken, { email: 'nope', consent: true })).status).toBe(422);
  expect(await count('leads')).toBe(0);
  const ok = await lead(s.reportToken, { email: 'owner@shop.example.com', consent: true });
  expect(ok.status).toBe(201);
  expect(await ok.text()).not.toContain('owner@');
  await lead(s.reportToken, { email: 'owner@shop.example.com', consent: true });
  const { rows } = await db.query('SELECT * FROM leads');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ email: 'owner@shop.example.com', consent_version: 'help-contact-v1' });
  expect(rows[0].consent_at).toBeTruthy();
  expect(logs.join('\n')).not.toContain('owner@');
  expect((await db.query("SELECT name FROM events ORDER BY id")).rows.map((r) => r.name)).toEqual(['scan_started', 'report_ready', 'help_requested']);
});

test('unknown, malformed and expired links fail closed and are purged', async () => {
  const s = await start(); await work();
  expect((await get('x'.repeat(43))).http).toBe(404);
  expect((await get("' OR 1=1 --")).http).toBe(404);
  await lead(s.reportToken, { email: 'owner@shop.example.com', consent: true });
  clock.t += 31 * 86_400_000;
  expect((await get(s.reportToken)).http).toBe(404);
  expect((await lead(s.reportToken, { email: 'a@b.co', consent: true })).status).toBe(404);
  await purgeExpired(db, clock.now());
  for (const t of ['scans', 'report_tokens', 'leads', 'findings', 'pages', 'offers', 'scan_jobs']) expect(await count(t), t).toBe(0);
});

test('delete removes the report and its lead; other submitters keep theirs', async () => {
  const a = await start({}, '203.0.113.1'); const b = await start({}, '203.0.113.2');
  expect(await count('scans')).toBe(1);
  expect(a.reportToken).not.toBe(b.reportToken);
  await work();
  await lead(a.reportToken, { email: 'a@shop.example.com', consent: true });
  expect(JSON.stringify(await get(b.reportToken))).not.toContain('a@shop');
  expect((await api.deleteReport(a.reportToken)).status).toBe(204);
  expect((await get(a.reportToken)).http).toBe(404);
  expect((await get(b.reportToken)).state).toBe('ready');
  expect(await count('leads')).toBe(0);
  await api.deleteReport(b.reportToken);
  expect(await count('scans')).toBe(0);
});

test('dedupe covers domain, market and feed for 6 hours only', async () => {
  await start(); await start({ storeUrl: 'www.shop.example.com' }); await start({ destinationCountry: 'US' });
  expect(await count('scans')).toBe(2);
  clock.t += 6 * 3_600_000 + 1;
  await start();
  expect(await count('scans')).toBe(3);
});

test('input is validated, and private-looking feeds are refused', async () => {
  for (const b of [{}, { storeUrl: 'http://10.0.0.1' }, { storeUrl: 'https://localhost' }, { storeUrl: SHOP, destinationCountry: 'USA' }, { storeUrl: SHOP, destinationCountry: 'ZZ' }, { storeUrl: SHOP, publicFeedUrl: 'https://f.example.com/x.xml?token=1' }, { storeUrl: SHOP, extra: 1 }])
    expect((await post(b)).status, JSON.stringify(b)).toBe(422);
  expect((await api.createScan(new Request('https://a.example.com', { method: 'POST', body: '{' }))).status).toBe(400);
  expect(await count('scans')).toBe(0);
});

test('per-IP and per-domain quotas, and a domain cooldown after Retry-After', async () => {
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await start({ storeUrl: `s${i}.example.com` }, '198.51.100.7')).status;
  expect(last).toBe(429);
  const seen = [];
  for (const c of ['US', 'CA', 'DE', 'FR', 'GB', 'IT']) seen.push((await start({ storeUrl: 'busy.example.com', destinationCountry: c }, `198.51.100.${c.charCodeAt(0)}`)).status);
  expect(seen).toEqual([202, 202, 202, 202, 429, 429]);

  const s = await start({ storeUrl: SHOP }, '192.0.2.50');
  while ((await db.query("SELECT 1 FROM scan_jobs WHERE state='queued' LIMIT 1")).rows.length) await work({ ...shopifyStore(), [`${SHOP}/`]: { status: 429, headers: { 'retry-after': '7200' } } });
  expect((await get(s.reportToken)).report.status).toBe('insufficient');
  clock.t += 60_000;
  expect((await start({ storeUrl: SHOP, destinationCountry: 'US' }, '192.0.2.51')).error).toBe('DOMAIN_COOLDOWN');
});

test('a job is claimed once, survives a dead worker, and never duplicates findings', async () => {
  const s = await start();
  const [one, two] = await Promise.all([claimJob(db, 'w1', clock.now()), claimJob(db, 'w2', clock.now())]);
  expect([one, two].filter(Boolean)).toHaveLength(1);
  expect((await work()).did).toBe(false);
  clock.t += 121_000;
  expect((await work()).did).toBe(true);
  const n = await count('findings');
  await db.query("UPDATE scan_jobs SET state='queued', lease_expires_at=NULL, attempts=0");
  await work();
  expect(await count('findings')).toBe(n);
  expect((await db.query('SELECT scan_id, rule_id, unit_key FROM findings GROUP BY 1,2,3 HAVING count(*)>1')).rows).toEqual([]);
  expect((await get(s.reportToken)).state).toBe('ready');
});

test('a job whose workers keep dying ends in a clear insufficient report', async () => {
  const s = await start();
  await claimJob(db, 'w1', clock.now()); clock.t += 121_000;
  await claimJob(db, 'w2', clock.now()); clock.t += 121_000;
  const { transport } = await work();
  expect(transport.log).toEqual([]);
  const r = await get(s.reportToken);
  expect(r.report).toMatchObject({ status: 'failed', score: null });
  expect(r.report.insufficientReason).toBeTruthy();
});

test('a worker that lost its lease cannot overwrite the report', async () => {
  const s = await start();
  const transport = new FixtureTransport(shopifyStore(), clock);
  await processNext(db, { workerId: 'slow', clock, transport, renderer: new FakeRenderer(), onStage: async (st) => { if (st === 'scoring') await db.query("UPDATE scan_jobs SET lease_owner='other'"); } });
  expect((await get(s.reportToken)).state).toBe('running');
  expect(await count('findings')).toBe(0);
});

test('report_viewed is recorded once per report', async () => {
  const s = await start(); await work();
  for (let i = 0; i < 2; i++) await api.markViewed(s.reportToken);
  expect((await db.query("SELECT 1 FROM events WHERE name='report_viewed'")).rows).toHaveLength(1);
});

test('small stores: score is published only when discovery was exhausted', async () => {
  const s = await start(); await work(shopRoutes({ tee: teePage }));
  const { report } = await get(s.reportToken);
  expect(report.counts.pdpInspected).toBe(1);
  expect(report.score).not.toBeNull();
});
