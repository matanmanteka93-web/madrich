import { describe, expect, test } from 'vitest';
import { checkUrl, isPublicIp, isForbiddenPath, normalizeStoreUrl, checkFeedUrl } from '@/net/policy';

describe('destination policy', () => {
  test('only HTTPS on 443 to public hostnames without credentials', () => {
    expect(checkUrl('https://shop.example.com/products/a').ok).toBe(true);
    for (const [u, reason] of [
      ['http://shop.example.com/', 'NOT_HTTPS'], ['https://shop.example.com:8443/', 'BAD_PORT'], ['https://u:p@shop.example.com/', 'CREDENTIALS'],
      ['https://localhost/', 'NOT_PUBLIC_HOST'], ['https://intranet/', 'NOT_PUBLIC_HOST'], ['https://127.0.0.1/', 'NOT_PUBLIC_HOST'], ['https://[::1]/', 'NOT_PUBLIC_HOST'],
      ['https://2130706433/', 'NOT_PUBLIC_HOST'], ['https://foo.internal/', 'NOT_PUBLIC_HOST'], ['https://printer.local/', 'NOT_PUBLIC_HOST'], ['ftp://a.com/', 'NOT_HTTPS'], ['nope', 'INVALID_URL'],
    ] as const) expect(checkUrl(u), u).toMatchObject({ ok: false, reason });
  });

  test('private, reserved and mapped addresses are not public', () => {
    for (const ip of ['10.0.0.1', '172.16.0.1', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '192.0.2.1', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', '2002:a00:1::', 'junk'])
      expect(isPublicIp(ip), ip).toBe(false);
    for (const ip of ['8.8.8.8', '23.227.38.65', '2606:4700::1111']) expect(isPublicIp(ip), ip).toBe(true);
  });

  test('transactional and account routes are forbidden, including localised and encoded ones', () => {
    for (const p of ['/cart', '/cart/add', '/cart.js', '/en-us/cart', '/checkout', '/checkouts/c/1', '/checkout-link/?products=1', '/buy/123:1', '/orders/1', '/account/login', '/my-account/', '/%63art', '/?add-to-cart=12', '/shop/?add-to-cart=3', '/wp-admin/', '/apps/x?wc-ajax=add_to_cart', '/fr/panier/../cart', '/shop/cart/', 'https://a.com//cart'])
      expect(isForbiddenPath(new URL(p, 'https://a.com')), p).toBe(true);
    for (const p of ['/products/cart-organizer', '/products/x?variant=1', '/collections/all', '/policies/refund-policy', '/product/checkout-counter/', '/cdn/shop/t/1/assets/cart.js', '/products/a%zz'])
      expect(isForbiddenPath(new URL(p, 'https://a.com')), p).toBe(false);
  });

  test('normalises merchant input', () => {
    expect(normalizeStoreUrl('Shop.Example.com')).toBe('https://shop.example.com/');
    expect(normalizeStoreUrl(' https://shop.example.com/products/a?x=1#y ')).toBe('https://shop.example.com/');
    expect(normalizeStoreUrl('http://shop.example.com')).toBe('https://shop.example.com/');
    expect(normalizeStoreUrl('https://10.0.0.1')).toBeNull();
    expect(normalizeStoreUrl('javascript:alert(1)')).toBeNull();
  });

  test('feed URLs carrying secrets are refused', () => {
    expect(checkFeedUrl('https://feeds.example.com/google.xml').ok).toBe(true);
    expect(checkFeedUrl('https://feeds.example.com/google.xml?token=abc')).toMatchObject({ ok: false, reason: 'LOOKS_PRIVATE' });
    expect(checkFeedUrl('https://feeds.example.com/google.xml?X-Amz-Signature=abc')).toMatchObject({ ok: false, reason: 'LOOKS_PRIVATE' });
    expect(checkFeedUrl('https://u:p@feeds.example.com/google.xml').ok).toBe(false);
  });
});
