import { expect, test } from 'vitest';
import { scan, transactional } from '../fixtures/harness';
import { mugRendered, SHOP, shopifyStore } from '../fixtures/stores';

const run = () => scan(shopifyStore(), { storeUrl: SHOP }, { [`${SHOP}/products/mug`]: mugRendered });

test('ProductGroup variants keep their own identifier, price, stock and handoff key', async () => {
  const { out, find, brief } = await run();
  expect(out.platform.name).toBe('shopify');
  expect(brief('A1', '/products/tee')).toBe('PASS PRODUCT_FOUND');
  expect(brief('A2', '/products/tee')).toBe('PASS PRODUCT_IN_SOURCE');

  expect(find('B1', '#111')).toMatchObject({ status: 'PASS', evidence: { observed: { value: '0012345678905' } } });
  expect(brief('B1', '#222')).toBe('FAIL IDENTIFIER_MISSING');
  expect(brief('B2', '#111')).toBe('N/A MPN_NOT_NEEDED');
  expect(find('B2', '#222')).toMatchObject({ status: 'PASS', evidence: { observed: { mpn: 'L-77', brand: 'Demo' } } });

  expect(find('C1', '#111')).toMatchObject({ status: 'PASS', evidence: { observed: { price: '25.00', currency: 'USD', parity: 'matches storefront data' } } });
  expect(find('C1', '#222')).toMatchObject({ status: 'PASS', evidence: { observed: { price: '27.00' } } });
  expect(find('C2', '#111').evidence.observed.availability).toBe('InStock');
  expect(find('C2', '#222')).toMatchObject({ status: 'PASS', evidence: { observed: { availability: 'OutOfStock' } } });

  for (const v of ['#111', '#222']) { expect(brief('D1', v)).toBe('PASS VARIANT_LINKED'); expect(brief('D2', v)).toBe('PASS ATTRIBUTES_PRESENT'); expect(find('G1', v).status).toBe('PASS'); }
  expect(find('D2', '#222').evidence.observed.size).toBe('Large');
});

test('a render-only Product passes A1 and fails A2', async () => {
  const { find, brief, renderer } = await run();
  expect(find('A1', '/products/mug')).toMatchObject({ status: 'PASS', evidence: { stage: 'rendered' } });
  expect(brief('A2', '/products/mug')).toBe('FAIL PRODUCT_ONLY_AFTER_JS');
  expect(find('A2', '/products/mug').evidence.stage).toBe('rendered'); // the cited path exists only after JavaScript
  expect(renderer.calls).toContain(`${SHOP}/products/mug`);
  expect(renderer.calls).not.toContain(`${SHOP}/products/tee`);
  expect(brief('D1', '#333')).toBe('N/A SINGLE_CONFIGURATION');
});

test('a price and stock contradiction fails both offer checks and a bad checksum fails B1', async () => {
  const { find, brief } = await run();
  expect(find('C1', '#444')).toMatchObject({ status: 'FAIL', reasonCode: 'PRICE_CONTRADICTS_STORE', evidence: { observed: { price: '49.00', storefront_price: '55.00' } } });
  expect(brief('C2', '#444')).toBe('FAIL STOCK_CONTRADICTS_STORE');
  expect(brief('B1', '#444')).toBe('FAIL IDENTIFIER_INVALID');
  expect(brief('G2', '#444')).toBe('UNKNOWN ELIGIBILITY_AMBIGUOUS');
});

test('the handoff pattern is only built in memory, shown redacted, and never requested', async () => {
  const { find, brief, transport } = await run();
  expect(find('G2', '#111')).toMatchObject({ status: 'PASS', reasonCode: 'HANDOFF_SHAPE_VALID', evidence: { observed: { route: '/buy/{variant_id}:1', note: 'Route shape checked; checkout not run.' } } });
  expect(brief('G2', '#222')).toBe('N/A NOT_BUYABLE');
  expect(transactional(transport)).toEqual([]);
});
