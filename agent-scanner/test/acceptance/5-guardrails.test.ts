import { expect, test } from 'vitest';
import { FakeRenderer, scan, transactional } from '../fixtures/harness';
import { ld, mugRaw, offer, SHOP, shopifyPage, shopifyStore, shopRoutes, teePage } from '../fixtures/stores';

const simple = (i: number, head?: string) => shopifyPage({ handle: `p${i}`, title: `P${i}`, options: ['Title'], variants: [{ id: 1000 + i, price: 100, available: true, options: ['Default Title'] }], head: head ?? ld({ '@type': 'Product', name: `P${i}`, url: `${SHOP}/products/p${i}`, offers: offer(1000 + i, `p${i}`, '1.00') }) });
const many = (n: number, head?: string) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, simple(i, head)]));

test('a throttled store keeps unobserved pages UNKNOWN and stops', async () => {
  let served = 0;
  const routes: any = shopRoutes(many(12));
  for (const k of Object.keys(routes)) if (k.includes('/products/')) { const html = routes[k]; routes[k] = () => (++served > 4 ? { status: 429, headers: { 'retry-after': '600' } } : html); }
  const { out, transport } = await scan(routes, { storeUrl: SHOP });
  const a1 = out.findings.filter((f) => f.ruleId === 'A1');
  expect(a1.filter((f) => f.status === 'PASS')).toHaveLength(4);
  expect(a1.filter((f) => f.status === 'UNKNOWN')).toHaveLength(6);
  expect(a1.some((f) => f.status === 'FAIL')).toBe(false);
  expect(out.score.score).toBeNull();
  expect(out.status).toBe('insufficient');
  expect(out.stopReason).toBe('THROTTLED');
  expect(transport.log.filter((l) => l.url.includes('/products/'))).toHaveLength(5);
});

test('a challenge on the homepage gives an insufficient report with no findings of absence', async () => {
  const { out, transport } = await scan({ ...shopifyStore(), [`${SHOP}/`]: { status: 403, headers: { 'cf-mitigated': 'challenge' }, body: 'x' } }, { storeUrl: SHOP });
  expect(out.status).toBe('insufficient');
  expect(out.stopReason).toBe('CHALLENGE');
  expect(out.findings.every((f) => f.status === 'UNKNOWN')).toBe(true);
  expect(transport.log).toHaveLength(2);
});

test('a slow store returns bounded partial results inside the wall budget', async () => {
  const routes: any = shopRoutes(many(12));
  for (const k of Object.keys(routes)) if (k.includes('/products/')) routes[k] = { body: routes[k], delayMs: 9_000 };
  const { out, clock } = await scan(routes, { storeUrl: SHOP });
  expect(clock.now() - Date.parse('2026-07-01T12:00:00Z')).toBeLessThanOrEqual(95_000);
  expect(out.caps).toContain('WALL_BUDGET');
  expect(['partial', 'insufficient']).toContain(out.status);
  expect(out.findings.filter((f) => f.ruleId === 'A1')).toHaveLength(10);
  expect(out.findings.some((f) => f.ruleId === 'A1' && f.status === 'FAIL')).toBe(false);
});

test('scan never exceeds 30 fetches and requests no transactional route', async () => {
  const { transport, out } = await scan(shopRoutes(many(40)), { storeUrl: SHOP });
  expect(transport.log.length).toBeLessThanOrEqual(30);
  expect(transactional(transport)).toEqual([]);
  expect(out.sample.pdpInspected).toBe(10);
  expect(out.status).toBe('complete');
});

test('remote contexts, external entities and page text cause no extra requests', async () => {
  const evil = simple(1, `${ld({ '@context': 'https://evil.example.net/context.jsonld', '@type': 'Product', name: 'P1' })}<meta http-equiv="refresh" content="0;url=https://evil.example.net/">`);
  const { transport, find } = await scan(shopRoutes({ p1: evil }, { [`${SHOP}/sitemap_products_1.xml`]: `<!DOCTYPE urlset [<!ENTITY e SYSTEM "https://evil.example.net/e">]><urlset><url><loc>${SHOP}/products/p1</loc></url><url><loc>https://evil.example.net/products/x</loc></url><url><loc>&e;</loc></url></urlset>` }), { storeUrl: SHOP });
  expect(transport.log.every((l) => new URL(l.url).origin === SHOP)).toBe(true);
  expect(find('A1').status).toBe('UNKNOWN');
});

test('an incomplete render never turns missing markup into a failure', async () => {
  const r = await scan(shopRoutes({ mug: mugRaw }), { storeUrl: SHOP }, {}, new FakeRenderer({}, ['blocked same-origin script']));
  expect(r.brief('A1')).toBe('UNKNOWN RENDER_INCOMPLETE');
  expect(r.brief('A2')).toBe('FAIL PRODUCT_NOT_IN_SOURCE');
  expect(r.find('C1').status).toBe('UNKNOWN');
  const complete = await scan(shopRoutes({ mug: mugRaw }), { storeUrl: SHOP });
  expect(complete.brief('A1')).toBe('FAIL NO_PRODUCT_MARKUP');
  expect(complete.find('C1').status).toBe('FAIL');
});

test('sampling is deterministic and unaffected by sitemap order', async () => {
  const pages = many(40), rev = Object.fromEntries(Object.entries(pages).reverse());
  const units = async (p: any) => (await scan(shopRoutes(p), { storeUrl: SHOP })).out.findings.filter((f) => f.ruleId === 'A1').map((f) => f.unitKey).sort();
  expect(await units(rev)).toEqual(await units(pages));
});

test('duplicate canonicals collapse when identity agrees; non-product pages are not sampled', async () => {
  const { out } = await scan(shopRoutes({ tee: teePage, 'tee-copy': teePage, story: '<html><head><title>Story</title></head><body><h1>Our story</h1></body></html>' }), { storeUrl: SHOP });
  expect(out.findings.filter((f) => f.ruleId === 'A1')).toHaveLength(1);
  expect(out.sample.pdpInspected).toBe(1);
});

test('variants per page are capped at three with the default first', async () => {
  const variants = [9, 5, 7, 3, 1].map((n) => ({ id: n, price: 100, available: true, options: [`S${n}`] }));
  const { out } = await scan(shopRoutes({ hat: shopifyPage({ handle: 'hat', title: 'Hat', options: ['Size'], variants }) }), { storeUrl: SHOP });
  expect(out.findings.filter((f) => f.ruleId === 'C1').map((f) => f.unitKey.split('#')[1])).toEqual(['1', '3', '9']); // 9 is the default; 5 and 7 are not sampled
  expect(out.sample).toMatchObject({ offersSampled: 3, offersKnown: 5 });
});
