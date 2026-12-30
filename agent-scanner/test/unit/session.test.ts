import { expect, test } from 'vitest';
import { FetchSession } from '@/net/session';
import { FakeClock, FixtureTransport, type Reply } from '../fixtures/harness';

const O = 'https://shop.example.com';
function setup(routes: Record<string, Reply | ((n: number) => Reply)>) {
  const clock = new FakeClock(), transport = new FixtureTransport({ [`${O}/robots.txt`]: 'User-agent: *\nDisallow: /private', ...routes }, clock);
  const session = new FetchSession({ transport, clock, origin: O });
  return { clock, transport, session };
}

test('one request per second per origin, robots first', async () => {
  const { session, transport } = setup({ [`${O}/a`]: 'a', [`${O}/b`]: 'b' });
  await Promise.all([session.get(`${O}/a`), session.get(`${O}/b`)]);
  expect(transport.log.map((l) => l.url)).toEqual([`${O}/robots.txt`, `${O}/a`, `${O}/b`]);
  for (let i = 1; i < 3; i++) expect(transport.log[i]!.at - transport.log[i - 1]!.at).toBeGreaterThanOrEqual(1000);
});

test('robots disallow and forbidden routes never reach the transport', async () => {
  const { session, transport } = setup({});
  expect(await session.get(`${O}/private/x`)).toMatchObject({ ok: false, reason: 'ROBOTS_DISALLOWED' });
  expect(await session.get(`${O}/cart`)).toMatchObject({ ok: false, reason: 'FORBIDDEN_ROUTE' });
  expect(await session.get('https://169.254.169.254/latest')).toMatchObject({ ok: false, reason: 'NOT_PUBLIC_HOST' });
  expect(await session.get('https://other.example.com/')).toMatchObject({ ok: false, reason: 'OUT_OF_SCOPE' });
  expect(transport.log.map((l) => l.url)).toEqual([`${O}/robots.txt`]);
});

test('every redirect hop is validated, counted and must stay in scope', async () => {
  const { session, transport } = setup({
    [`${O}/r`]: { status: 302, headers: { location: '/cart' } },
    [`${O}/ext`]: { status: 302, headers: { location: 'https://evil.example.net/' } },
    [`${O}/meta`]: { status: 302, headers: { location: 'http://169.254.169.254/' } },
    [`${O}/ok`]: { status: 301, headers: { location: '/ok2' } }, [`${O}/ok2`]: 'fine',
  });
  expect(await session.get(`${O}/r`)).toMatchObject({ ok: false, reason: 'FORBIDDEN_ROUTE' });
  expect(await session.get(`${O}/ext`)).toMatchObject({ ok: false, reason: 'OUT_OF_SCOPE' });
  expect(await session.get(`${O}/meta`)).toMatchObject({ ok: false, reason: 'NOT_HTTPS' });
  expect(await session.get(`${O}/ok`)).toMatchObject({ ok: true, url: `${O}/ok2`, body: 'fine' });
  expect(transport.log).toHaveLength(6);
  expect(session.stats.fetches).toBe(6);
});

for (const status of [401, 403, 429]) {
  test(`${status} stops the origin with no retry or bypass`, async () => {
    const { session, transport } = setup({ [`${O}/a`]: { status, headers: { 'retry-after': '120' } }, [`${O}/b`]: 'b' });
    expect(await session.get(`${O}/a`)).toMatchObject({ ok: false, reason: status === 429 ? 'THROTTLED' : 'BLOCKED' });
    expect(await session.get(`${O}/b`)).toMatchObject({ ok: false, reason: 'ORIGIN_STOPPED' });
    expect(transport.log).toHaveLength(2);
    if (status === 429) expect(session.stats.retryAfterMs).toBe(120_000);
  });
}

test('a challenge page served with 200 stops the origin', async () => {
  const { session } = setup({ [`${O}/a`]: '<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script></body></html>' });
  expect(await session.get(`${O}/a`)).toMatchObject({ ok: false, reason: 'CHALLENGE' });
  expect(session.stopped(O)).toBe('CHALLENGE');
});

test('robots.txt 5xx or network failure stops the origin; 404 allows it', async () => {
  for (const r of [{ status: 503 }, { error: 'ECONNRESET' }]) {
    const { session, transport } = setup({ [`${O}/robots.txt`]: r, [`${O}/a`]: 'a' });
    expect(await session.get(`${O}/a`)).toMatchObject({ ok: false, reason: 'ROBOTS_UNREACHABLE' });
    expect(transport.log.every((l) => l.url.endsWith('/robots.txt'))).toBe(true);
  }
  const { session } = setup({ [`${O}/robots.txt`]: { status: 404 }, [`${O}/a`]: 'a' });
  expect(await session.get(`${O}/a`)).toMatchObject({ ok: true });
});

test('503 with a short Retry-After is retried once after waiting; a long one is not', async () => {
  const s = setup({ [`${O}/a`]: (n) => (n === 1 ? { status: 503, headers: { 'retry-after': '3' } } : 'ok') });
  expect(await s.session.get(`${O}/a`)).toMatchObject({ ok: true });
  expect(s.transport.log[2]!.at - s.transport.log[1]!.at).toBeGreaterThanOrEqual(3000);
  const l = setup({ [`${O}/a`]: { status: 503, headers: { 'retry-after': '600' } } });
  expect(await l.session.get(`${O}/a`)).toMatchObject({ ok: false, reason: 'SERVER_ERROR' });
  expect(l.transport.log).toHaveLength(2);
});

test('fetch budget, wall budget and size caps are recorded', async () => {
  const many = setup(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${O}/${i}`, 'x'])));
  const out = [];
  for (let i = 0; i < 35; i++) out.push(await many.session.get(`${O}/${i}`));
  expect(many.transport.log).toHaveLength(30);
  expect(out.at(-1)).toMatchObject({ ok: false, reason: 'FETCH_BUDGET' });
  expect([...many.session.caps]).toEqual(['FETCH_BUDGET']);

  const slow = setup({ [`${O}/a`]: { body: 'x', delayMs: 86_000 }, [`${O}/b`]: 'b' });
  await slow.session.get(`${O}/a`);
  expect(await slow.session.get(`${O}/b`)).toMatchObject({ ok: false, reason: 'WALL_BUDGET' });

  const big = setup({ [`${O}/a`]: 'x'.repeat(2 * 1024 * 1024 + 1) });
  expect(await big.session.get(`${O}/a`)).toMatchObject({ ok: false, reason: 'SIZE_CAP' });
});
