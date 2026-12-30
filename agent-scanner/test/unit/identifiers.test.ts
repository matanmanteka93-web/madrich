import { expect, test } from 'vitest';
import { checkGtin, isPlaceholder } from '@/extract/identifiers';

test('accepts valid GS1 check digits and keeps leading zeros', () => {
  expect(checkGtin('gtin13', '0012345678905')).toEqual({ ok: true, value: '0012345678905' });
  expect(checkGtin('gtin12', '012345678905')).toEqual({ ok: true, value: '012345678905' });
  expect(checkGtin('gtin', '4006381333931').ok).toBe(true);
  expect(checkGtin('gtin8', '96385074').ok).toBe(true);
  expect(checkGtin('isbn', '978-0-306-40615-7')).toEqual({ ok: true, value: '9780306406157' });
});

test('rejects bad checksum, wrong length, all zeros and non-digits', () => {
  expect(checkGtin('gtin13', '4006381333932')).toMatchObject({ ok: false, reason: 'BAD_CHECK_DIGIT' });
  expect(checkGtin('gtin13', '012345678905')).toMatchObject({ ok: false, reason: 'BAD_LENGTH' });
  expect(checkGtin('gtin13', '0000000000000')).toMatchObject({ ok: false, reason: 'ALL_ZERO' });
  expect(checkGtin('gtin', 'SKU-12345678')).toMatchObject({ ok: false, reason: 'NOT_NUMERIC' });
  expect(checkGtin('isbn', '0306406152')).toMatchObject({ ok: false, reason: 'BAD_LENGTH' });
  expect(checkGtin('isbn', '4006381333931')).toMatchObject({ ok: false, reason: 'NOT_ISBN13' });
});

test('placeholders are exact matches only', () => {
  for (const p of ['', '  ', 'n/a', 'N/A', 'unknown', 'none']) expect(isPlaceholder(p)).toBe(true);
  for (const p of ['Unknown Mortal', 'NA-100', '0815']) expect(isPlaceholder(p)).toBe(false);
});
