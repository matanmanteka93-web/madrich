import ipaddr from 'ipaddr.js';
import { parse as parseDomain } from 'tldts';

export type UrlReason = 'INVALID_URL' | 'NOT_HTTPS' | 'BAD_PORT' | 'CREDENTIALS' | 'NOT_PUBLIC_HOST' | 'LOOKS_PRIVATE';
export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: UrlReason };

const RESERVED_TLDS = new Set(['local', 'localhost', 'internal', 'intranet', 'lan', 'home', 'corp', 'test', 'invalid', 'onion', 'arpa', 'private']);

export function checkUrl(input: string | URL): UrlCheck {
  let url: URL;
  try { url = new URL(input); } catch { return { ok: false, reason: 'INVALID_URL' }; }
  if (url.protocol !== 'https:') return { ok: false, reason: 'NOT_HTTPS' };
  if (url.username || url.password) return { ok: false, reason: 'CREDENTIALS' };
  if (url.port !== '') return { ok: false, reason: 'BAD_PORT' };
  const host = url.hostname.replace(/\.$/, '');
  const d = parseDomain(host);
  if (d.isIp || !host.includes('.') || !d.domain || RESERVED_TLDS.has(host.split('.').at(-1)!)) return { ok: false, reason: 'NOT_PUBLIC_HOST' };
  return { ok: true, url };
}

/** Only globally routable unicast addresses; anything unrecognised is denied. */
export function isPublicIp(ip: string): boolean {
  try {
    const a = ipaddr.parse(ip);
    if (a.range() !== 'unicast') return false;
    if (a.kind() === 'ipv6') return (a as ipaddr.IPv6).parts[0]! >= 0x2000 && (a as ipaddr.IPv6).parts[0]! < 0x4000;
    const [x, y] = (a as ipaddr.IPv4).octets as [number, number];
    return !(x === 198 && (y === 18 || y === 19));
  } catch { return false; }
}

const TRANSACTIONAL = new Set(['cart', 'checkout', 'checkouts', 'checkout-link', 'orders', 'order', 'order-received', 'order-tracking', 'account', 'my-account', 'login', 'logout', 'register', 'customer_authentication', 'wp-admin', 'wp-login']);
const ACTION_PARAMS = ['add-to-cart', 'wc-ajax', 'remove_item', 'undo_item', 'apply_coupon', 'add_to_wishlist', 'logout'];
const LOCALE = /^[a-z]{2}([-_][a-z]{2,4})?$/i;

/** Routes that could create or read buyer state. Checked before any request, on every hop. */
export function isForbiddenPath(url: URL): boolean {
  if (ACTION_PARAMS.some((p) => url.searchParams.has(p))) return true;
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { /* keep the raw path */ }
  const segs = path.split(/[/\\]+/).filter(Boolean).map((s) => s.toLowerCase());
  if (segs[0] && LOCALE.test(segs[0])) segs.shift();
  const [first, second] = segs;
  if (!first) return false;
  const bare = (s: string) => s.replace(/\.(js|json|php)$/, '');
  if (TRANSACTIONAL.has(bare(first))) return true;
  if (first === 'buy' && /^(\d|~)/.test(second ?? '')) return true;
  // WordPress installed in a subdirectory, e.g. /shop/cart/
  return !/^(products?|collections|cdn|wp-content|pages|blogs?|policies)$/.test(first) && TRANSACTIONAL.has(bare(segs.at(-1)!));
}

/** Accepts what a merchant would type and returns the storefront root, or null. */
export function normalizeStoreUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 2048) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) return null;
  const c = checkUrl(raw.replace(/^http:\/\//i, 'https://').replace(/^(?!https:\/\/)/i, 'https://'));
  return c.ok ? `${c.url.origin}/` : null;
}

const SECRET_PARAM = /(token|secret|passw|pwd|api[-_]?key|access[-_]?key|auth|signature|credential|session)|^(key|sig|sign|hash|jwt)$/i;
/** Private feeds are out of scope, so URLs that look like they carry a secret are refused outright. */
export function checkFeedUrl(input: string): UrlCheck {
  const c = checkUrl(input);
  if (!c.ok) return c;
  if ([...c.url.searchParams.keys()].some((k) => SECRET_PARAM.test(k))) return { ok: false, reason: 'LOOKS_PRIVATE' };
  return c;
}

export const registrableDomain = (host: string) => parseDomain(host, { allowPrivateDomains: true }).domain;
export const sameSite = (a: URL, b: URL) => { const d = registrableDomain(a.hostname); return !!d && d === registrableDomain(b.hostname); };
