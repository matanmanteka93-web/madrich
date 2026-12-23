import { expect, test } from 'vitest';
import { parseFeed } from '@/extract/feed';

const rss = (inner: string, head = '<lastBuildDate>Wed, 01 Jul 2026 10:00:00 GMT</lastBuildDate>') =>
  `<?xml version="1.0"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>t</title>${head}${inner}</channel></rss>`;
const row = `<item><g:id>0012</g:id><title>Mug &amp; co</title><link>https://shop.example/p/mug</link><g:price>12.50 USD</g:price><g:availability>in_stock</g:availability><g:gtin>0012345678905</g:gtin></item>`;

test('parses Google Merchant RSS, keeping ids as strings', () => {
  const r = parseFeed(rss(row), 'application/xml');
  expect(r.kind).toBe('rss');
  expect(r.contentTimestamp).toBe('2026-07-01T10:00:00.000Z');
  expect(r.rows[0]).toMatchObject({ id: '0012', title: 'Mug & co', gtin: '0012345678905', price: { amount: '12.50', currency: 'USD' }, availability: 'in_stock' });
  expect(r.validRows).toBe(1);
});

test('parses Atom with an updated timestamp', () => {
  const r = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:g="http://base.google.com/ns/1.0"><updated>2026-07-01T10:00:00Z</updated><entry><g:id>1</g:id><title>a</title><link href="https://shop.example/p/a"/><g:price>1 EUR</g:price><g:availability>out of stock</g:availability></entry></feed>`, '');
  expect(r.kind).toBe('atom');
  expect(r.rows[0]!.link).toBe('https://shop.example/p/a');
  expect(r.validRows).toBe(1);
  expect(r.contentTimestamp).toBe('2026-07-01T10:00:00.000Z');
});

test('parses TSV and quoted CSV without a timestamp', () => {
  const t = parseFeed('id\ttitle\tlink\tprice\tavailability\tidentifier_exists\n7\tA\thttps://shop.example/p/a\t5.00 USD\tin stock\tno\n', 'text/tab-separated-values');
  expect(t.rows[0]).toMatchObject({ id: '7', identifierExists: false });
  expect(t.contentTimestamp).toBeNull();
  const c = parseFeed('id,title,link,price,availability\r\n"8","A ""big"", mug",https://shop.example/p/b,"5.00 USD",in_stock\r\n', 'text/csv');
  expect(c.rows[0]!.title).toBe('A "big", mug');
});

test('a sitemap, HTML or rows missing required fields are not valid feeds', () => {
  expect(parseFeed('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://a.example/</loc></url></urlset>', 'application/xml').kind).toBe('unsupported');
  expect(parseFeed('<!doctype html><html><body>hi, there</body></html>', 'text/html').kind).toBe('unsupported');
  expect(parseFeed(rss(row.replace('12.50 USD', '12.50')), '').validRows).toBe(0);
});

test('external entities are never expanded', () => {
  const r = parseFeed(`<!DOCTYPE rss [<!ENTITY x SYSTEM "https://evil.example/x">]>${rss(row.replace('Mug &amp; co', '&x;')).replace(/^<\?xml[^>]*>/, '')}`, '');
  expect(r.rows[0]!.title).toBe('&x;');
});
