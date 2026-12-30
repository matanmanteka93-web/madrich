import { LIMITS } from './config';
import { discover, policyLinks, type Candidate } from './discover';
import { parseFeed } from './extract/feed';
import { propStr } from './extract/graph';
import { extractPage, type PageFacts } from './extract/page';
import { bindPrimary } from './extract/primary';
import { checkFeedUrl } from './net/policy';
import { FetchSession, systemClock, type Clock, type FetchResult } from './net/session';
import type { Transport } from './net/transport';
import type { Renderer } from './render/types';
import { evaluateScan, isProductPage, renderPriority, type FeedObservation, type OfferSummary, type PageRecord } from './rules/evaluate';
import { safeUrl, urlKey } from './sanitize';
import { dedupeFindings, scoreFindings, type ScoreResult } from './score';
import type { Finding, Platform } from './types';

export interface ScanInput { storeUrl: string; publicFeedUrl?: string; destinationCountry?: string }
export interface ScanDeps { transport: Transport; renderer?: Renderer; clock?: Clock; onStage?: (stage: string) => void | Promise<void> }
export type ScanStatus = 'complete' | 'partial' | 'insufficient' | 'failed';
export interface ScanOutput {
  status: ScanStatus;
  origin: string;
  scannedAt: string;
  platform: { name: Platform; detection: 'confirmed' | 'assets only' | 'none' };
  market: string | null;
  score: ScoreResult;
  findings: Finding[];
  offers: OfferSummary[];
  pages: { key: string; url: string | undefined; state: string; render: string }[];
  sample: { pdpAttempted: number; pdpInspected: number; offersSampled: number; offersKnown: number; candidates: number; unconfirmed: number; policyPages: number; discoveryExhausted: boolean };
  caps: string[];
  stopReason: string | null;
  stats: { fetches: number; errors: number; retryAfterMs: number; durationMs: number; renderMs: number; renders: number; stageMs: Record<string, number> };
}

/** Failures that mean "we could not look", as opposed to "this is not a product page any more". */
const UNREAD = new Set(['SERVER_ERROR', 'TIMEOUT', 'NETWORK_ERROR', 'SIZE_CAP', 'HTTP_ERROR', 'BLOCKED', 'THROTTLED', 'CHALLENGE', 'PASSWORD_PROTECTED', 'ORIGIN_STOPPED', 'FETCH_BUDGET', 'WALL_BUDGET', 'NON_PUBLIC_ADDRESS']);
const HALT = new Set(['BLOCKED', 'THROTTLED', 'CHALLENGE', 'PASSWORD_PROTECTED', 'ORIGIN_STOPPED', 'FETCH_BUDGET', 'WALL_BUDGET']);

const pathKey = (u: string) => new URL(urlKey(u, { selectors: false })!).pathname;

function identity(f: PageFacts): string {
  if (f.product?.variants.length) return `v:${f.product.variants.map((v) => v.id).sort().join(',')}`;
  const p = bindPrimary(f);
  return p.state === 'found' ? `n:${propStr(p.node, 'sku') ?? ''}|${(propStr(p.node, 'name') ?? '').toLowerCase()}` : `h:${f.heading ?? ''}`;
}

export async function runScan(input: ScanInput, deps: ScanDeps): Promise<ScanOutput> {
  const clock = deps.clock ?? systemClock;
  const session = new FetchSession({ transport: deps.transport, clock });
  const stageMs: Record<string, number> = {};
  let stage = '', stageAt = session.startedAt;
  const enter = async (next: string) => {
    if (stage) stageMs[stage] = clock.now() - stageAt;
    stage = next; stageAt = clock.now();
    await deps.onStage?.(next);
  };

  // ---- homepage ----
  await enter('homepage');
  const homeRes = await session.get(input.storeUrl, { scope: 'settle' });
  session.origin = homeRes.ok ? new URL(homeRes.url).origin : new URL(input.storeUrl).origin;
  const origin = session.origin;
  const home = homeRes.ok ? extractPage(homeRes.body, homeRes.url) : undefined;
  const canCrawl = homeRes.ok || ['ROBOTS_DISALLOWED', 'SERVER_ERROR', 'NOT_FOUND', 'SIZE_CAP'].includes(homeRes.reason);

  // ---- discovery ----
  await enter('discovery');
  const found = canCrawl && !session.stopped() ? await discover(session, home, extractPage) : { candidates: [] as Candidate[], exhausted: false, caps: [] as string[] };

  // ---- product pages ----
  await enter('product pages');
  const pages: PageRecord[] = [], byCanonical = new Map<string, string[]>(), shells: PageFacts[] = [];
  const reserve = LIMITS.maxPolicyPages + (input.publicFeedUrl ? 2 : 1);
  let attempted = 0, unconfirmed = 0, halt: string | undefined;
  const unread = (url: string, why: string) => { const key = pathKey(url); if (!pages.some((p) => p.key === key)) pages.push({ key, url, unobserved: why, render: 'not_needed' }); };
  const accept = (facts: PageFacts): PageRecord | undefined => {
    const canonical = facts.canonical ?? facts.url, ck = urlKey(canonical, { selectors: false })!, id = identity(facts);
    const known = byCanonical.get(ck) ?? [];
    if (known.includes(id)) return undefined;
    byCanonical.set(ck, [...known, id]);
    let key = known.length ? pathKey(facts.url) : pathKey(canonical);
    for (let n = 2; pages.some((p) => p.key === key); n++) key = `${pathKey(facts.url)}~${n}`;
    const rec: PageRecord = { key, url: known.length ? facts.url : canonical, raw: facts, render: 'not_needed' };
    pages.push(rec);
    return rec;
  };
  for (const c of found.candidates) {
    if (pages.length >= LIMITS.targetPdps) break;
    if (halt) { unread(c.url, halt); continue; }
    if (session.remainingFetches() <= reserve) { session.caps.add('FETCH_BUDGET'); halt = 'FETCH_BUDGET'; unread(c.url, halt); continue; }
    attempted++;
    const res = await session.get(c.url);
    if (!res.ok) {
      if (UNREAD.has(res.reason)) unread(c.url, res.reason);
      if (HALT.has(res.reason)) halt = res.reason;
      continue;
    }
    const facts = extractPage(res.body, res.url);
    if (isProductPage(facts)) accept(facts);
    else if (!facts.heading) shells.push(facts);
    else unconfirmed++;
  }

  // ---- policy pages ----
  await enter('policy pages');
  const sitePages: PageFacts[] = home ? [home] : [];
  const links = policyLinks([...(home ? [home] : []), ...pages.flatMap((p) => (p.raw ? [p.raw] : []))], origin);
  let sitePagesInspected = !!home, policyPages = 0;
  for (const url of links) {
    const res = await session.get(url);
    if (res.ok) { sitePages.push(extractPage(res.body, res.url)); policyPages++; }
    else if (!['NOT_FOUND', 'OUT_OF_SCOPE', 'FORBIDDEN_ROUTE'].includes(res.reason)) sitePagesInspected = false;
  }

  // ---- feed ----
  await enter('feed');
  const feed = await readFeed(session, input.publicFeedUrl, [...sitePages, ...pages.flatMap((p) => (p.raw ? [p.raw] : []))]);

  // ---- rendering ----
  await enter('rendering');
  let renders = 0, renderMs = 0;
  const render = async (facts: PageFacts): Promise<{ state: PageRecord['render']; facts?: PageFacts }> => {
    const budgetMs = Math.min(LIMITS.renderMs, session.remainingMs());
    if (!deps.renderer) return { state: 'failed' };
    if (session.stopped()) return { state: 'incomplete' };
    if (budgetMs < 1_000) { session.caps.add('WALL_BUDGET'); return { state: 'capped' }; }
    if (renders >= LIMITS.maxRenders) { session.caps.add('RENDER_CAP'); return { state: 'capped' }; }
    renders++;
    const r = await deps.renderer.render({ url: facts.url, html: facts.source, session, budgetMs });
    renderMs += r.ms;
    if (!r.ok) return { state: 'failed' };
    return { state: r.incomplete.length ? 'incomplete' : 'ok', facts: extractPage(r.html, facts.url) };
  };
  const wanting = pages.map((p, i) => ({ p, i, pri: p.raw ? renderPriority(p.raw, clock.now()) : 0 })).filter((x) => x.pri > 0).sort((a, b) => b.pri - a.pri || a.i - b.i);
  for (const { p } of wanting) { const r = await render(p.raw!); p.render = r.state; p.rendered = r.facts; }
  for (const facts of shells) {
    if (pages.length >= LIMITS.targetPdps) break;
    const r = await render(facts);
    if (r.facts && isProductPage(r.facts)) { const rec = accept(r.facts); if (rec) { rec.raw = facts; rec.rendered = r.facts; rec.render = r.state; } }
    else if (r.state === 'ok') unconfirmed++;
    else unread(facts.url, r.state === 'capped' ? 'RENDER_NOT_RUN' : 'RENDER_INCOMPLETE');
  }

  // ---- evaluation ----
  await enter('scoring');
  const evaluation = evaluateScan({ pages, sitePages, sitePagesInspected, feed, destinationCountry: input.destinationCountry, now: clock.now() });
  const inspected = pages.filter((p) => !p.unobserved).length;
  const hardCaps = [...session.caps];
  const exhausted = found.exhausted && !halt && !hardCaps.some((c) => c !== 'RENDER_CAP') && found.candidates.length > 0;
  const findings = dedupeFindings(evaluation.findings);
  const score = scoreFindings({ findings, pdpInspected: inspected, pdpKnown: pages.length, discoveryExhausted: exhausted });

  const seen = pages.flatMap((p) => (p.rendered ?? p.raw ? [(p.rendered ?? p.raw)!] : []));
  const names = [...new Set(seen.map((f) => f.platform).filter((x) => x !== 'unknown'))];
  const assets = [...seen, ...sitePages];
  const hint: Platform[] = [...(assets.some((f) => f.signals.shopify.asset) ? ['shopify' as const] : []), ...(assets.some((f) => f.signals.woocommerce.asset) ? ['woocommerce' as const] : [])];
  const platform: ScanOutput['platform'] = names.length === 1 ? { name: names[0]!, detection: 'confirmed' } : !names.length && hint.length === 1 ? { name: hint[0]!, detection: 'assets only' } : { name: 'unknown', detection: 'none' };
  const markets = [...new Set([...seen, ...(home ? [home] : [])].map((f) => f.market).filter((m): m is string => !!m))];

  const stopReason = session.stopped(origin) ?? (homeRes.ok ? null : homeRes.reason);
  const status: ScanStatus = score.score !== null
    ? hardCaps.length || stopReason || pages.some((p) => p.unobserved) ? 'partial' : 'complete'
    : !pages.length && !homeRes.ok && !session.stopped(origin) ? 'failed' : 'insufficient';
  stageMs[stage] = clock.now() - stageAt;

  return {
    status, origin, scannedAt: new Date(clock.now()).toISOString(), platform,
    market: input.destinationCountry ?? (markets.length === 1 ? markets[0]! : null),
    score, findings, offers: evaluation.offers,
    pages: pages.map((p) => ({ key: p.key, url: safeUrl(p.url), state: p.unobserved ?? 'inspected', render: p.render })),
    sample: { pdpAttempted: Math.max(attempted, pages.length), pdpInspected: inspected, offersSampled: evaluation.offers.length, offersKnown: evaluation.offersKnown, candidates: found.candidates.length, unconfirmed, policyPages, discoveryExhausted: exhausted },
    caps: [...new Set([...hardCaps, ...found.caps])].sort(), stopReason,
    stats: { ...session.stats, durationMs: clock.now() - session.startedAt, renderMs, renders, stageMs },
  };
}

async function readFeed(session: FetchSession, supplied: string | undefined, pages: PageFacts[]): Promise<FeedObservation> {
  const url = supplied ?? [...new Set(pages.flatMap((p) => p.feedLinks))].sort().find((u) => checkFeedUrl(u).ok);
  if (!url) return { state: 'none' };
  const res: FetchResult = await session.get(url, { scope: 'feed', maxBytes: LIMITS.maxFeedBytes, accept: 'application/xml,text/xml,text/csv,text/tab-separated-values,*/*;q=0.5' });
  if (res.ok) return { state: 'read', feed: parseFeed(res.body, res.contentType), supplied: !!supplied };
  if (res.reason === 'NOT_FOUND') return supplied ? { state: 'missing' } : { state: 'none' };
  const reason = res.reason === 'BLOCKED' ? 'FEED_NOT_PUBLIC' : res.reason === 'SIZE_CAP' ? 'FEED_TOO_LARGE' : res.reason === 'ROBOTS_DISALLOWED' ? 'FEED_ROBOTS_DISALLOWED' : 'FEED_UNREACHABLE';
  return { state: 'unavailable', reason };
}
