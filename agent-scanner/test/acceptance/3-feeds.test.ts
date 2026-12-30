import { expect, test } from 'vitest';
import { scan } from '../fixtures/harness';
import { lampPage, ld, merchantFeed, offer, SHOP, shopifyPage, shopRoutes, teePage, type Row } from '../fixtures/stores';

const FEED = 'https://feeds.example.net/google.xml';
const pen = (gtin?: string, extra = {}) => shopifyPage({ handle: 'pen', title: 'Pen', options: ['Title'], variants: [{ id: 555, price: 300, available: true, sku: 'PEN', options: ['Default Title'] }], head: ld({ '@type': 'Product', name: 'Pen', url: `${SHOP}/products/pen`, sku: 'PEN', ...(gtin ? { gtin13: gtin } : {}), ...extra, offers: offer(555, 'pen', '3.00') }) });
const rows: Row[] = [
  { id: '111', link: `${SHOP}/products/tee?variant=111`, price: '25.00 USD', availability: 'in_stock' },
  { id: '222', link: `${SHOP}/products/tee?variant=222`, price: '27.00 USD', availability: 'out_of_stock' },
  { id: '555', link: `${SHOP}/products/pen?variant=555`, price: '3.00 USD', availability: 'in_stock' },
];
const run = (feed: any, page = pen(), publicFeedUrl: string | undefined = FEED, input = {}) =>
  scan({ ...shopRoutes({ tee: teePage, pen: page }), 'https://feeds.example.net/robots.txt': { status: 404 }, [FEED]: feed }, { storeUrl: SHOP, publicFeedUrl, ...input });

test('a fresh matching feed passes F1 and F2', async () => {
  const { brief, find } = await run(merchantFeed(rows));
  expect(brief('F1')).toBe('PASS FEED_VALID');
  expect(brief('F2')).toBe('PASS FEED_FRESH_AND_MATCHING');
  expect(find('F2').evidence.observed).toMatchObject({ rows_compared: 3, rows_matching: 3, timestamp: 'fresh' });
});

test('zero-prefixed GTINs survive the feed and a mapped feed ID can satisfy B1', async () => {
  const { find } = await run(merchantFeed(rows.map((r) => (r.id === '555' ? { ...r, gtin: '0012345678905' } : r))));
  expect(find('B1', '#555')).toMatchObject({ status: 'PASS', evidence: { observed: { value: '0012345678905', source: 'feed' } } });
  expect(find('B1', '#222').status).toBe('FAIL');
});

test('identifier_exists=no is N/A only when nothing contradicts it', async () => {
  const no = rows.map((r) => (r.id === '555' ? { ...r, identifierExists: 'no' } : r));
  const clean = await run(merchantFeed(no));
  expect(clean.brief('B1', '#555')).toBe('N/A DECLARED_NO_IDENTIFIERS');
  expect(clean.brief('B2', '#555')).toBe('N/A DECLARED_NO_IDENTIFIERS');
  const contradicted = await run(merchantFeed(no), pen('4006381333932'));
  expect(contradicted.brief('B1', '#555')).toBe('FAIL IDENTIFIER_INVALID');
});

test('disagreeing valid identifiers fail', async () => {
  const { brief } = await run(merchantFeed(rows.map((r) => (r.id === '555' ? { ...r, gtin: '0012345678905' } : r))), pen('4006381333931'));
  expect(brief('B1', '#555')).toBe('FAIL IDENTIFIER_CONFLICT');
});

test('private, missing and unsupplied feeds', async () => {
  const priv = await run({ status: 403 });
  expect([priv.brief('F1'), priv.brief('F2')]).toEqual(['UNKNOWN FEED_NOT_PUBLIC', 'UNKNOWN NO_USABLE_FEED']);
  expect((await run({ status: 404 })).brief('F1')).toBe('FAIL FEED_NOT_FOUND');
  expect((await run('<html><body>x</body></html>')).brief('F1')).toBe('FAIL FEED_INVALID');
  expect((await run({ error: 'TIMEOUT' })).brief('F1')).toBe('UNKNOWN FEED_UNREACHABLE');
  const none = await scan(shopRoutes({ tee: teePage, pen: pen() }), { storeUrl: SHOP });
  expect(none.brief('F1')).toBe('UNKNOWN NO_PUBLIC_FEED');
});

test('stale, missing and future timestamps; Last-Modified proves nothing', async () => {
  expect((await run(merchantFeed(rows, 'Sun, 28 Jun 2026 06:00:00 GMT'))).brief('F2')).toBe('FAIL FEED_STALE');
  const none = await run({ body: merchantFeed(rows, null), headers: { 'last-modified': 'Wed, 01 Jul 2026 11:00:00 GMT' } });
  expect(none.brief('F2')).toBe('UNKNOWN FEED_NO_TIMESTAMP');
  expect(none.find('F2').evidence.observed).toMatchObject({ timestamp: 'missing', rows_matching: 3 });
  expect((await run(merchantFeed(rows, 'Wed, 01 Jul 2026 13:00:00 GMT'))).brief('F2')).toBe('UNKNOWN FEED_FUTURE_TIMESTAMP');
});

test('a price mismatch fails F2 and the exact offer only, even without a timestamp', async () => {
  const { brief } = await run(merchantFeed(rows.map((r) => (r.id === '111' ? { ...r, price: '26.00 USD' } : r)), null));
  expect(brief('F2')).toBe('FAIL FEED_MISMATCH');
  expect(brief('C1', '#111')).toBe('FAIL PRICE_CONTRADICTS_FEED');
  expect(brief('C1', '#222')).toBe('PASS PRICE_READABLE');
});

test('only same-market rows compare; an explicit same-market currency mismatch fails', async () => {
  const other = await run(merchantFeed(rows.map((r) => ({ ...r, price: '1.00 EUR', country: 'DE' }))));
  expect(other.brief('F2')).toBe('UNKNOWN FEED_TOO_FEW_MATCHES');
  expect(other.find('C1', '#111').status).toBe('PASS');
  const same = await run(merchantFeed(rows.map((r) => ({ ...r, price: r.price.replace('USD', 'EUR'), country: 'US' }))));
  expect(same.brief('F2')).toBe('FAIL FEED_MISMATCH');
  const undeclared = await run(merchantFeed(rows.map((r) => ({ ...r, price: r.price.replace('USD', 'EUR') }))));
  expect(undeclared.brief('F2')).toBe('UNKNOWN FEED_TOO_FEW_MATCHES');
});

test('parent-only feed rows never match a variant', async () => {
  const { brief } = await run(merchantFeed([{ id: 'x', link: `${SHOP}/products/tee`, price: '1.00 USD', availability: 'in_stock' }]));
  expect(brief('F2')).toBe('UNKNOWN FEED_TOO_FEW_MATCHES');
  expect(brief('C1', '#111')).toBe('PASS PRICE_READABLE');
});

test('a bad checksum is reported with its reason', async () => {
  const { find } = await scan(shopRoutes({ lamp: lampPage }), { storeUrl: SHOP });
  expect(find('B1', '#444').evidence.observed).toMatchObject({ value: '4006381333932', problem: 'BAD_CHECK_DIGIT' });
});
