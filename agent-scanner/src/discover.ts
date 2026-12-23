import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { LIMITS } from './config';
import type { PageFacts } from './extract/page';
import { isForbiddenPath } from './net/policy';
import type { FetchSession } from './net/session';

export interface Candidate { url: string; bucket: string }
export interface Discovery { candidates: Candidate[]; exhausted: boolean; caps: string[] }

const PRODUCT_PATH = /\/(products?|produkte?|produit|producto|prodotto)\/[^/]+\/?$/i;
const COLLECTION_PATH = /\/(collections|product-category|categoria-producto)\/[^/]+\/?$|\/shop\/?$/i;

/** Same-origin, query-free product candidate, or undefined. Paths only nominate; the page itself must confirm. */
export function candidateUrl(href: string, origin: string, trusted: boolean): string | undefined {
  let u: URL;
  try { u = new URL(href); } catch { return undefined; }
  if (u.origin !== origin || isForbiddenPath(u)) return undefined;
  u.search = ''; u.hash = '';
  u.pathname = u.pathname.replace(/\/collections\/[^/]+(?=\/products\/)/, '');
  if (u.pathname === '/' || /\.(jpe?g|png|webp|gif|pdf|xml)$/i.test(u.pathname)) return undefined;
  if (COLLECTION_PATH.test(u.pathname)) return undefined;
  return trusted || PRODUCT_PATH.test(u.pathname) ? u.href : undefined;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Round-robin across buckets; SHA-256 of the URL inside each bucket. */
export function sampleOrder(cands: Candidate[]): Candidate[] {
  const buckets = new Map<string, Candidate[]>();
  for (const c of cands) buckets.set(c.bucket, [...(buckets.get(c.bucket) ?? []), c]);
  const lists = [...buckets.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, l]) => l.map((c) => ({ c, h: sha(c.url) })).sort((a, b) => (a.h < b.h ? -1 : 1)).map((x) => x.c));
  const out: Candidate[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) out.push(l[i]!);
  return out;
}

export async function discover(session: FetchSession, home: PageFacts | undefined, extract: (html: string, url: string) => PageFacts): Promise<Discovery> {
  const origin = session.origin!, found = new Map<string, Candidate>(), caps = new Set<string>();
  let exhausted = true;
  const add = (href: string, bucket: string, trusted: boolean) => {
    const url = candidateUrl(href, origin, trusted);
    if (!url || found.has(url) || !session.allowedByRobots(new URL(url))) return;
    if (found.size >= LIMITS.maxCandidates) { caps.add('CANDIDATE_CAP'); exhausted = false; return; }
    found.set(url, { url, bucket });
  };

  const declared = session.sitemaps().filter((s) => { try { return new URL(s).origin === origin; } catch { return false; } });
  const queue = (declared.length ? declared : [`${origin}/sitemap.xml`]).map((url) => ({ url, depth: 0 }));
  const seen = new Set(queue.map((q) => q.url));
  let read = 0;
  while (queue.length) {
    if (read >= LIMITS.maxSitemaps) { caps.add('SITEMAP_CAP'); exhausted = false; break; }
    if (found.size >= LIMITS.maxCandidates) { caps.add('CANDIDATE_CAP'); exhausted = false; break; }
    const { url, depth } = queue.shift()!;
    if (/\.gz$/i.test(new URL(url).pathname)) { exhausted = false; continue; }
    read++;
    const res = await session.get(url, { accept: 'application/xml,text/xml' });
    if (!res.ok) { if (res.reason !== 'NOT_FOUND') exhausted = false; if (session.stopped()) break; continue; }
    const $ = load(res.body, { xml: true });
    const locs = (sel: string) => $(sel).toArray().map((e) => $(e).text().trim()).filter((l) => l.startsWith('https://'));
    const children = locs('sitemapindex > sitemap > loc').filter((l) => { try { return new URL(l).origin === origin; } catch { return false; } });
    if (children.length && depth < 2) {
      const isProduct = (l: string) => /product/i.test(new URL(l).pathname) && !/(cat|tag|category|collection)/i.test(new URL(l).pathname);
      const productish = children.filter(isProduct);
      for (const c of (productish.length ? productish : children)) if (!seen.has(c)) { seen.add(c); queue.push({ url: c, depth: depth + 1 }); }
    }
    const trusted = /product/i.test(new URL(url).pathname) && !/(cat|tag|category|collection)/i.test(new URL(url).pathname);
    for (const l of locs('urlset > url > loc')) add(l, url, trusted);
  }

  if (found.size < LIMITS.targetPdps && home && !session.stopped()) {
    for (const l of home.links) add(l.href, `${origin}/`, false);
    const collections = [...new Set(home.links.map((l) => { try { const u = new URL(l.href); return u.origin === origin && COLLECTION_PATH.test(u.pathname) && !isForbiddenPath(u) ? `${u.origin}${u.pathname}` : ''; } catch { return ''; } }).filter(Boolean))].sort();
    if (collections.length > LIMITS.maxCollections) exhausted = false;
    for (const url of collections.slice(0, LIMITS.maxCollections)) {
      if (found.size >= LIMITS.targetPdps * 2) { exhausted = false; break; }
      const res = await session.get(url);
      if (!res.ok) { exhausted = false; if (session.stopped()) break; continue; }
      const page = extract(res.body, res.url);
      for (const l of page.links) add(l.href, url, false);
      if (page.links.some((l) => /[?&]page=\d+|\/page\/\d+/.test(l.href))) exhausted = false;
    }
  }
  return { candidates: sampleOrder([...found.values()]), exhausted, caps: [...caps] };
}

const POLICY = /(shipping|delivery|return|refund|versand|retoure|widerruf|livraison|retour|envio|devolucion|spedizion|resi)/i;
export function policyLinks(pages: PageFacts[], origin: string): string[] {
  const out = new Map<string, number>();
  for (const p of pages) for (const l of p.links) {
    let u: URL;
    try { u = new URL(l.href); } catch { continue; }
    if (u.origin !== origin || isForbiddenPath(u) || PRODUCT_PATH.test(u.pathname) || COLLECTION_PATH.test(u.pathname)) continue;
    const inPath = POLICY.test(u.pathname), inText = POLICY.test(l.text) && l.text.length < 60;
    if (!inPath && !inText) continue;
    out.set(`${u.origin}${u.pathname}`, inPath ? 0 : 1);
  }
  return [...out.entries()].sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1)).slice(0, LIMITS.maxPolicyPages).map(([u]) => u);
}
