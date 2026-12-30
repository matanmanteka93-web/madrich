import { expect, test } from 'vitest';
import { scan, transactional } from '../fixtures/harness';
import { WOO, wooPlainPage, wooRoutes, wooStore, wooLampPage, wooChairPage } from '../fixtures/stores';

const run = (destinationCountry?: string) => scan(wooStore(), { storeUrl: WOO, destinationCountry });

test('Microdata with itemref binds the exact offer and advertised handoff link', async () => {
  const { out, find, brief, transport } = await run();
  expect(out.platform.name).toBe('woocommerce');
  expect(find('A1', 'desk-lamp')).toMatchObject({ status: 'PASS', parserPath: expect.stringContaining('microdata') });
  expect(find('B1', 'desk-lamp').evidence.observed.value).toBe('4006381333931');
  expect(find('C1', 'desk-lamp')).toMatchObject({ status: 'PASS', evidence: { observed: { price: '39.00' } } });
  expect(brief('G1', 'desk-lamp')).toBe('PASS BUY_ROUTE_KEY_FOUND');
  expect(brief('G2', 'desk-lamp')).toBe('PASS HANDOFF_ADVERTISED');
  expect(transactional(transport)).toEqual([]);
});

test('the exact variation is mapped; a link for its sibling is not borrowed', async () => {
  const { find, brief } = await run();
  expect(find('C1', '#71').evidence.observed.price).toBe('120.00');
  expect(find('C1', '#72').evidence.observed.price).toBe('140.00');
  expect(brief('D1', '#72')).toBe('PASS VARIANT_LINKED');
  expect(brief('G2', '#72')).toBe('PASS HANDOFF_ADVERTISED');
  expect(brief('G2', '#71')).toBe('UNKNOWN HANDOFF_NOT_PUBLISHED');
});

test('organization shipping and returns are inherited; an offer-level policy overrides them', async () => {
  const { find } = await run();
  expect(find('E1', '#71')).toMatchObject({ status: 'PASS', evidence: { observed: { source: 'organization', destination: 'CA, US' } } });
  expect(find('E2', '#71')).toMatchObject({ status: 'PASS', evidence: { observed: { source: 'organization', days: 14 } } });
  expect(find('E2', 'desk-lamp')).toMatchObject({ status: 'PASS', evidence: { observed: { source: 'offer', category: 'MerchantReturnNotPermitted', country: 'US', fees: 'not stated in markup' } } });
});

test('a selected destination is honoured exactly', async () => {
  const mx = await run('MX');
  expect(mx.brief('E1', '#71')).toBe('FAIL SHIPPING_NOT_OFFERED_TO_COUNTRY');
  expect(mx.brief('E2', '#71')).toBe('FAIL RETURNS_COUNTRY_NOT_COVERED');
  const ca = await run('CA');
  expect(ca.brief('E1', '#71')).toBe('PASS SHIPPING_STRUCTURED');
  // The US-only override does not apply in Canada, so the store policy does.
  expect(ca.find('E2', 'desk-lamp')).toMatchObject({ status: 'PASS', evidence: { observed: { source: 'organization', country: 'CA' } } });
});

test('without a published route the handoff stays UNKNOWN, with the manual path as a diagnostic', async () => {
  const { find } = await run();
  expect(find('G2', 'rug')).toMatchObject({ status: 'UNKNOWN', reasonCode: 'HANDOFF_NOT_PUBLISHED', evidence: { observed: { manual_path: 'add-to-cart form observed' } } });
});

test('prose-only policy fails when the relevant pages were inspected, and is UNKNOWN when they were not', async () => {
  const prose = await scan(wooRoutes({ rug: wooPlainPage }, { org: false }), { storeUrl: WOO });
  expect(prose.brief('E1', 'rug')).toBe('FAIL SHIPPING_NOT_STRUCTURED');
  expect(prose.brief('E2', 'rug')).toBe('FAIL RETURNS_NOT_STRUCTURED');
  const unseen = await scan(wooRoutes({ rug: wooPlainPage }, { org: false, extra: { [`${WOO}/shipping-policy/`]: { status: 500 } } }), { storeUrl: WOO });
  expect(unseen.brief('E1', 'rug')).toBe('UNKNOWN POLICY_PAGES_NOT_INSPECTED');
});

test('checkout links with coupons, wrong quantity or broken products are not credited', async () => {
  const withLink = (q: string) => scan(wooRoutes({ 'desk-lamp': wooLampPage.replace('products=51:1', q) }), { storeUrl: WOO });
  expect((await withLink('products=51:1&amp;coupon=X')).brief('G2')).toBe('UNKNOWN HANDOFF_UNSUPPORTED_PARAMS');
  expect((await withLink('products=51:2')).brief('G2')).toBe('UNKNOWN HANDOFF_NOT_PUBLISHED');
  expect((await withLink('products=51')).brief('G2')).toBe('PASS HANDOFF_ADVERTISED');
  expect((await withLink('products=DL-1:1')).brief('G2')).toBe('PASS HANDOFF_ADVERTISED');
  expect((await withLink('products=51:x')).brief('G2')).toBe('FAIL HANDOFF_MALFORMED');
  expect((await withLink('products=')).brief('G2')).toBe('FAIL HANDOFF_MALFORMED');
});

test('a chair without variations data lacks an exact buy key', async () => {
  const r = await scan(wooRoutes({ chair: wooChairPage.replace(/data-product_variations='[^']*'/, 'data-product_variations="false"') }), { storeUrl: WOO });
  expect(r.brief('G1', 'CH-OAK')).toBe('FAIL ONLY_PARENT_ID');
});
