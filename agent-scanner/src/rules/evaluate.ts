import { matchCheckoutLink } from '../adapters/woocommerce';
import { DIMENSION_NAMES, toDimension, type Dimension } from '../adapters/types';
import { LIMITS } from '../config';
import type { FeedRow, ParsedFeed } from '../extract/feed';
import { isValidRow } from '../extract/feed';
import { isNode, isType, propNodes, propStr, propStrs, stripSchema, type GNode, type Graph } from '../extract/graph';
import { checkGtin, GTIN_FIELDS, isPlaceholder, type GtinField } from '../extract/identifiers';
import { buildLeaves, sampleLeaves, type Leaf } from '../extract/leaves';
import { sameAmount, type Money } from '../extract/money';
import type { PageFacts } from '../extract/page';
import { bindPrimary, type Primary } from '../extract/primary';
import { clip, safeUrl, urlKey } from '../sanitize';
import { RULES } from '../score';
import type { Evidence, Finding, Stage, Status } from '../types';
import { boundOffer, feedPrice, feedStockAgrees, isUnavailable, readAvailability, readPrice, stockAgrees, type Availability } from './offer';
import { evaluateReturns, evaluateShipping, type PolicyVerdict } from './policies';

export interface PageRecord {
  key: string; url: string;
  /** Why the page was never read, when it was not. */
  unobserved?: string;
  raw?: PageFacts; rendered?: PageFacts;
  render: 'not_needed' | 'ok' | 'incomplete' | 'failed' | 'capped';
}
export type FeedObservation =
  | { state: 'none' }
  | { state: 'missing' }
  | { state: 'unavailable'; reason: string }
  | { state: 'read'; feed: ParsedFeed; supplied: boolean };
export interface ScanEvidence {
  pages: PageRecord[];
  /** Homepage and policy pages. */
  sitePages: PageFacts[];
  sitePagesInspected: boolean;
  feed: FeedObservation;
  destinationCountry?: string;
  now: number;
}
export interface OfferSummary { pageKey: string; url?: string; productKey: string; variantKey: string; signals: Record<string, string | number | boolean | null> }
export interface Evaluation { findings: Finding[]; offers: OfferSummary[]; offersKnown: number }

type Obs = Evidence['observed'];
interface Ctx { page: PageRecord; facts: PageFacts; primary: Primary; stage: Stage; leaf: Leaf; siblings: Leaf[]; row?: FeedRow; rowComparable: boolean; absent: { proven: boolean; reason: string } }

const usableOffers = (f: PageFacts, p: Primary) => p.state === 'found' && buildLeaves(f, p).some((l) => l.offer.state === 'bound');

/** Rendering is spent only on pages whose source is incomplete or contradicts itself. */
export function renderPriority(f: PageFacts, now: number): number {
  const p = bindPrimary(f);
  if (p.state !== 'found') return 3;
  if (!usableOffers(f, p)) return 2;
  for (const l of buildLeaves(f, p)) {
    const o = boundOffer(l);
    if (!o || !l.platform) continue;
    const price = readPrice(f.graph, o, now), a = readAvailability(o).value;
    if (price.ok && l.platform.price && f.currency === price.money.currency && !sameAmount(price.money.amount, l.platform.price)) return 1;
    if (a && l.platform.available !== undefined && stockAgrees(a, l.platform.available) === false) return 1;
  }
  return 0;
}

export function isProductPage(f: PageFacts): boolean {
  const p = bindPrimary(f);
  if (p.state === 'found') return true;
  return !!f.heading && (f.platform !== 'unknown' || f.signals.shopify.form || f.signals.woocommerce.form);
}

export function evaluateScan(e: ScanEvidence): Evaluation {
  const findings: Finding[] = [], offers: OfferSummary[] = [];
  const checkedAt = new Date(e.now).toISOString();
  const emit = (ruleId: string, unitKey: string, status: Status, reasonCode: string, parserPath: string, evidence: Evidence) => {
    const observed: Obs = {};
    for (const [k, v] of Object.entries(evidence.observed)) observed[k] = typeof v === 'string' ? clip(v) : v;
    findings.push({ ruleId, unitKey, status, reasonCode, parserPath: clip(parserPath, 200), checkedAt, evidence: { ...evidence, url: evidence.url ? safeUrl(evidence.url) : undefined, observed, warnings: evidence.warnings?.slice(0, 5) } });
  };

  // Site-wide @id index, limited to pages already read in this scan.
  const everyPage = [...e.sitePages, ...e.pages.flatMap((p) => [p.raw, p.rendered])].filter((f): f is PageFacts => !!f);
  const look = (id: string) => { for (const f of everyPage) { const n = f.graph.byId.get(id); if (n && n.types.length) return n; } return undefined; };

  // ---- pages, primaries, leaves ----
  const views = e.pages.map((page) => {
    if (page.unobserved || !page.raw) return { page };
    const rawP = bindPrimary(page.raw), renP = page.rendered ? bindPrimary(page.rendered) : undefined;
    const useRendered = !!page.rendered && renP?.state === 'found' && (rawP.state !== 'found' || !usableOffers(page.raw, rawP) || page.render === 'ok' && usableOffers(page.rendered, renP));
    const facts = useRendered ? page.rendered! : page.raw;
    const primary = useRendered ? renP! : rawP.state === 'found' ? rawP : renP?.state === 'unknown' ? renP : rawP;
    const leaves = buildLeaves(facts, primary);
    return { page, seen: { rawP, renP, facts, primary, stage: (useRendered ? 'rendered' : 'raw') as Stage, leaves, sampled: sampleLeaves(leaves, LIMITS.variantsPerPdp) } };
  });
  // A page without markup that missed the render cap is judged absent only when rendering proved nothing appears on the pages we did render.
  const rendered = views.filter((v) => v.seen && v.seen.rawP.state === 'none' && v.page.render !== 'capped');
  const capProven = rendered.length > 0 && rendered.every((v) => v.page.render === 'ok' && v.seen!.renP?.state === 'none');
  const absence = (v: (typeof views)[number]) => {
    const { page, seen } = v, s = seen!;
    if (s.primary.state === 'unknown') return { proven: false, reason: s.primary.reason };
    if (page.render === 'ok' || page.render === 'not_needed' || (page.render === 'capped' && capProven)) return { proven: true, reason: '' };
    return { proven: false, reason: page.render === 'capped' ? 'RENDER_NOT_RUN' : page.render === 'failed' ? 'RENDER_FAILED' : 'RENDER_INCOMPLETE' };
  };

  // ---- feed matching ----
  const feedRows = e.feed.state === 'read' ? e.feed.feed.rows : [];
  const byId = new Map<string, FeedRow[]>(), byUrl = new Map<string, FeedRow[]>();
  const push = (m: Map<string, FeedRow[]>, k: string | undefined, r: FeedRow) => { if (k) m.set(k, [...(m.get(k) ?? []), r]); };
  for (const r of feedRows) { push(byId, r.id, r); push(byUrl, r.link ? urlKey(r.link) : undefined, r); }
  // Shopify's Google channel writes ids as shopify_{country}_{product}_{variant}.
  for (const r of feedRows) { const m = r.id?.match(/^shopify_[A-Za-z]{2}_\d+_(\d+)$/); if (m) push(byId, m[1], r); }
  const allLeaves = views.flatMap((v) => v.seen?.leaves.map((l) => ({ l, f: v.seen!.facts })) ?? []);
  const skuCount = new Map<string, number>();
  const leafSku = (l: Leaf) => l.platform?.sku ?? propStr(l.node, 'sku');
  for (const { l } of allLeaves) { const s = leafSku(l); if (s) skuCount.set(s, (skuCount.get(s) ?? 0) + 1); }

  const comparable = (r: FeedRow, facts: PageFacts, currency?: string) => {
    if (r.market) return r.market === facts.market;
    if (!r.link || !currency) return false;
    const locale = (u: string) => { try { return new URL(u).origin + (new URL(u).pathname.match(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/i)?.[0] ?? ''); } catch { return ''; } };
    return locale(r.link) === locale(facts.url) && feedPrice(r, e.now)?.currency === currency;
  };
  const matchRow = (l: Leaf, facts: PageFacts): { row?: FeedRow; comparable: boolean } => {
    const sku = leafSku(l);
    let hits = (l.platform && byId.get(l.platform.id)) || (sku && skuCount.get(sku) === 1 ? byId.get(sku) : undefined) || [];
    if (!hits.length) {
      const keys = new Set([l.url && urlKey(l.url), ...(l.single ? [urlKey(facts.url), facts.canonical && urlKey(facts.canonical)] : [])].filter((x): x is string => !!x));
      // A parent URL never identifies one variant of a family.
      if (l.single !== true) for (const k of [urlKey(facts.url, { selectors: false }), facts.canonical && urlKey(facts.canonical, { selectors: false })]) if (k) keys.delete(k);
      hits = [...new Set([...keys].flatMap((k) => byUrl.get(k) ?? []))];
    }
    const cur = currentMoney(l, facts, e.now)?.currency ?? facts.currency;
    const same = hits.filter((r) => comparable(r, facts, cur));
    if (same.length === 1) return { row: same[0], comparable: true };
    if (same.length > 1) return { comparable: false };
    return { row: hits.length === 1 ? hits[0] : undefined, comparable: false };
  };

  const site = { orgs: collectOrgs(everyPage) };
  const f2: { price: boolean; stock: boolean; key: string }[] = [];
  let sampled = 0, offersKnown = 0;

  for (const v of views) {
    const { page } = v;
    if (!v.seen) {
      for (const r of RULES.filter((x) => x.unit !== 'store')) {
        const unit = r.unit === 'page' ? page.key : `${page.key}#unobserved`;
        emit(r.id, unit, 'UNKNOWN', 'PAGE_NOT_OBSERVED', 'none', { url: page.url, observed: { why: page.unobserved ?? 'not fetched' } });
      }
      continue;
    }
    const { facts, primary, rawP, renP, stage, leaves } = v.seen;
    const absent = absence(v);

    // A1 / A2
    const path = primary.state === 'found' ? `${primary.node.path} via ${primary.binding}` : 'none';
    const foundStage: Stage = rawP.state === 'found' ? (renP?.state === 'found' ? 'both' : 'raw') : 'rendered';
    const jsonBroken = page.raw!.errors.includes('JSONLD_PARSE_ERROR');
    if (primary.state === 'found') {
      emit('A1', page.key, 'PASS', 'PRODUCT_FOUND', path, { url: page.url, stage: foundStage, observed: { type: primary.node.types.join(', '), name: propStr(primary.node, 'name') ?? null, format: primary.node.syntax, bound_by: primary.binding }, warnings: jsonBroken ? ['Another JSON-LD block on this page is not valid JSON.'] : undefined });
    } else if (!absent.proven) emit('A1', page.key, 'UNKNOWN', absent.reason, path, { url: page.url, stage: page.rendered ? 'both' : 'raw', observed: { unsupported: facts.unsupported.join(', ') || null } });
    else emit('A1', page.key, 'FAIL', jsonBroken ? 'JSONLD_INVALID' : 'NO_PRODUCT_MARKUP', path, { url: page.url, stage: page.rendered ? 'both' : 'raw', observed: { product_markup: 'none found on this page' } });

    if (rawP.state === 'found') emit('A2', page.key, 'PASS', 'PRODUCT_IN_SOURCE', `${rawP.node.path} via ${rawP.binding}`, { url: page.url, stage: 'raw', observed: { type: rawP.node.types.join(', ') } });
    else if (rawP.state === 'unknown') emit('A2', page.key, 'UNKNOWN', rawP.reason, 'none', { url: page.url, stage: 'raw', observed: {} });
    else emit('A2', page.key, 'FAIL', renP?.state === 'found' ? 'PRODUCT_ONLY_AFTER_JS' : 'PRODUCT_NOT_IN_SOURCE', path, { url: page.url, stage: renP?.state === 'found' ? 'rendered' : 'raw', observed: { initial_response: 'no Product found' } });

    offersKnown += leaves.length;
    for (const leaf of v.seen.sampled) {
      if (sampled >= LIMITS.maxOffers) break;
      sampled++;
      const m = matchRow(leaf, facts);
      const c: Ctx = { page, facts, primary, stage, leaf, siblings: leaves, row: m.row, rowComparable: m.comparable, absent };
      const unit = `${page.key}#${clip(leaf.key, 80)}`;
      const url = leaf.url ?? page.url;
      const put = (rule: string, r: Verdict) => emit(rule, unit, r.status, r.reason, r.path ?? leaf.node?.path ?? leaf.parent?.path ?? 'none', { url, stage, observed: r.observed ?? {}, warnings: r.warnings });
      const c1 = rulePrice(c, e.now), c2 = ruleStock(c);
      put('B1', ruleGtin(c)); put('B2', ruleMpn(c));
      put('C1', c1); put('C2', c2);
      put('D1', ruleVariantLink(c)); put('D2', ruleAttributes(c));
      put('E1', policy(c, e, (o) => evaluateShipping(facts.graph, o, orgsFor(facts, o, site.orgs, look), look, e.destinationCountry), 'shippingDetails', 'SHIPPING_NOT_STRUCTURED'));
      put('E2', policy(c, e, (o) => evaluateReturns(facts.graph, o, leaf.node, orgsFor(facts, o, site.orgs, look), look, e.destinationCountry), 'hasMerchantReturnPolicy', 'RETURNS_NOT_STRUCTURED'));
      put('G1', ruleBuyKey(c)); put('G2', ruleHandoff(c, c2));

      const money = currentMoney(leaf, facts, e.now), avail = boundOffer(leaf) ? readAvailability(boundOffer(leaf)!).value : undefined;
      offers.push({ pageKey: page.key, url: safeUrl(url), productKey: propStr(primary.state === 'found' ? primary.node : undefined, 'name') ? clip(propStr((primary as { node: GNode }).node, 'name')!, 120) : page.key, variantKey: clip(leaf.key, 80), signals: { price: money?.amount ?? null, currency: money?.currency ?? null, availability: avail ?? null, platform_variant: leaf.platform?.id ?? null } });
      if (m.row && m.comparable && isValidRow(m.row) && money) {
        const fp = feedPrice(m.row, e.now)!;
        const stock = avail ? feedStockAgrees(avail, m.row) : leaf.platform?.available === undefined ? undefined : leaf.platform.available === (m.row.availability !== undefined && !/out/i.test(m.row.availability));
        if (stock !== undefined) f2.push({ key: unit, price: fp.currency === money.currency && sameAmount(fp.amount, money.amount), stock });
      }
    }
  }

  if (!e.pages.length) for (const r of RULES.filter((x) => x.unit !== 'store')) emit(r.id, 'store#unobserved', 'UNKNOWN', 'NO_PRODUCT_PAGES_OBSERVED', 'none', { observed: {} });
  evaluateFeed(e, f2, sampled, emit);
  return { findings, offers, offersKnown };
}

interface Verdict { status: Status; reason: string; observed?: Obs; path?: string; warnings?: string[] }
const v = (status: Status, reason: string, observed: Obs = {}, extra: Partial<Verdict> = {}): Verdict => ({ status, reason, observed, ...extra });
/** Absence is a failure only where the page was fully inspected. */
const missing = (c: Ctx, reason: string, observed: Obs = {}): Verdict => (c.absent.proven || (c.leaf.node && c.leaf.offer.state === 'bound') ? v('FAIL', reason, observed) : v('UNKNOWN', c.absent.reason, observed));

export function currentMoney(l: Leaf, f: PageFacts, now: number): Money | undefined {
  const o = boundOffer(l);
  if (o) { const p = readPrice(f.graph, o, now); if (p.ok) return p.money; }
  return l.platform?.price && f.currency ? { amount: l.platform.price, currency: f.currency } : undefined;
}

// ---------- B ----------
interface Id { field: GtinField; raw: string; source: 'markup' | 'feed'; path: string }
function identifiers(c: Ctx): Id[] {
  const out: Id[] = [];
  const nodes = [c.leaf.node, ...(c.leaf.offer.state === 'bound' ? c.leaf.offer.offers : [])];
  for (const n of nodes) for (const field of GTIN_FIELDS) for (const raw of propStrs(n, field)) if (raw.trim()) out.push({ field, raw, source: 'markup', path: `${n!.path}.${field}` });
  if (c.row?.gtin) out.push({ field: 'gtin', raw: c.row.gtin, source: 'feed', path: `feed row ${c.row.index + 1}` });
  return out;
}
const declaredNone = (c: Ctx, ids: Id[]) => c.row?.identifierExists === false && !ids.length && !propStr(c.leaf.node, 'mpn') && !c.row.mpn;

function ruleGtin(c: Ctx): Verdict {
  const ids = identifiers(c), checked = ids.map((i) => ({ ...i, check: checkGtin(i.field, i.raw) }));
  const good = checked.filter((i) => i.check.ok) as (Id & { check: { ok: true; value: string } })[];
  const byField = new Map<string, Set<string>>();
  for (const g of good) {
    // The feed's gtin column has no declared length, so compare it with the markup value of the same width.
    const width = g.field === 'gtin' ? String(g.check.value.length) : g.field === 'isbn' ? '13' : g.field.slice(4);
    byField.set(width, (byField.get(width) ?? new Set()).add(g.check.value));
  }
  const clash = [...byField.values()].find((s) => s.size > 1);
  if (clash) return v('FAIL', 'IDENTIFIER_CONFLICT', { values: [...clash].sort().join(' vs ') }, { path: good[0]!.path });
  const best = good[0];
  if (best) {
    const bad = checked.find((i) => !i.check.ok);
    return v('PASS', 'IDENTIFIER_VALID', { field: best.field, value: best.check.value, source: best.source }, { path: best.path, warnings: ['A valid check digit confirms the format, not that the number was issued.', ...(bad ? [`Another ${bad.field} value on this item is not valid.`] : [])] });
  }
  const bad = checked[0];
  if (bad) return v('FAIL', 'IDENTIFIER_INVALID', { field: bad.field, value: bad.raw, problem: bad.check.ok ? null : bad.check.reason, source: bad.source }, { path: bad.path });
  if (declaredNone(c, ids)) return v('N/A', 'DECLARED_NO_IDENTIFIERS', { identifier_exists: 'no' }, { path: `feed row ${c.row!.index + 1}` });
  if (!c.leaf.node && c.leaf.parent && GTIN_FIELDS.some((f) => propStr(c.leaf.parent, f))) return v('UNKNOWN', 'IDENTIFIER_NOT_VARIANT_SPECIFIC', { note: 'An identifier is on the parent product and cannot be tied to one variant.' });
  return missing(c, 'IDENTIFIER_MISSING');
}

function brandOf(c: Ctx): string | undefined {
  for (const n of [c.leaf.node, c.leaf.parent]) for (const b of n?.props.get('brand') ?? []) {
    const s = typeof b === 'string' ? b : isNode(b) ? propStr(b, 'name') : propStr(c.facts.graph.byId.get(b.ref), 'name');
    if (s?.trim()) return s.trim();
  }
  return c.row?.brand;
}
function ruleMpn(c: Ctx): Verdict {
  const mpns = [c.leaf.node, ...(c.leaf.offer.state === 'bound' ? c.leaf.offer.offers : [])].flatMap((n) => propStrs(n, 'mpn'));
  const mpn = mpns[0] ?? c.row?.mpn, brand = brandOf(c), ids = identifiers(c);
  if (mpn === undefined) {
    if (ids.some((i) => checkGtin(i.field, i.raw).ok)) return v('N/A', 'MPN_NOT_NEEDED', { note: 'A valid GTIN is present.' });
    if (declaredNone(c, ids)) return v('N/A', 'DECLARED_NO_IDENTIFIERS', { identifier_exists: 'no' });
    return missing(c, 'MPN_MISSING', { mpn: null, brand: brand ?? null });
  }
  if (isPlaceholder(mpn)) return v('FAIL', 'MPN_PLACEHOLDER', { mpn, brand: brand ?? null });
  if (!brand || isPlaceholder(brand)) return missing(c, 'BRAND_MISSING', { mpn, brand: brand ?? null });
  const sku = c.leaf.platform?.sku ?? propStr(c.leaf.node, 'sku');
  return v('PASS', 'BRAND_AND_MPN_PRESENT', { mpn, brand }, { warnings: sku === mpn ? ['The part number equals the SKU. Confirm the manufacturer assigned it.'] : undefined });
}

// ---------- C ----------
function offerProblem(c: Ctx): Verdict | undefined {
  const o = c.leaf.offer;
  if (o.state === 'range') return v('FAIL', 'PRICE_RANGE_ONLY', { note: 'Only a price range covers this variant.' });
  if (o.state === 'ambiguous') return v('UNKNOWN', 'OFFER_NOT_VARIANT_SPECIFIC', { note: 'The offer in markup cannot be tied to this variant.' });
  if (o.state === 'absent') return missing(c, 'OFFER_MISSING');
  return undefined;
}
function rulePrice(c: Ctx, now: number): Verdict {
  const problem = offerProblem(c);
  if (problem) return problem;
  const offers = (c.leaf.offer as { offers: GNode[] }).offers, reads = offers.map((o) => readPrice(c.facts.graph, o, now));
  const first = reads[0]!, path = offers[0]!.path;
  if (reads.length > 1 && !reads.every((r) => r.ok && first.ok && r.money.currency === first.money.currency && sameAmount(r.money.amount, first.money.amount))) return v('UNKNOWN', 'MULTIPLE_OFFERS', { offers: reads.length }, { path });
  if (!first.ok) return v(first.reason === 'PRICE_AMBIGUOUS' ? 'UNKNOWN' : 'FAIL', first.reason, first.observed, { path });
  const { amount, currency } = first.money, observed: Obs = { price: amount, currency, read_from: first.from };
  let parity = 'not checked';
  const shown = c.leaf.platform?.price;
  if (shown && c.facts.currency === currency) {
    if (!sameAmount(shown, amount)) return v('FAIL', 'PRICE_CONTRADICTS_STORE', { ...observed, storefront_price: shown }, { path });
    parity = 'matches storefront data';
  }
  const fp = c.rowComparable && c.row ? feedPrice(c.row, now) : undefined;
  if (fp && fp.currency === currency) {
    if (!sameAmount(fp.amount, amount)) return v('FAIL', 'PRICE_CONTRADICTS_FEED', { ...observed, feed_price: fp.amount }, { path });
    parity = parity === 'not checked' ? 'matches feed' : 'matches storefront data and feed';
  }
  return v('PASS', 'PRICE_READABLE', { ...observed, parity }, { path });
}
function ruleStock(c: Ctx): Verdict {
  if (c.leaf.offer.state === 'range') return missing(c, 'OFFER_MISSING', { note: 'No offer covers this exact variant.' });
  const problem = offerProblem(c);
  if (problem) return problem;
  const offers = (c.leaf.offer as { offers: GNode[] }).offers, reads = offers.map(readAvailability), path = offers[0]!.path;
  const a = reads[0]!;
  if (a.conflict || reads.some((r) => r.value !== a.value)) return v('UNKNOWN', 'MULTIPLE_OFFERS', { offers: reads.length }, { path });
  if (!a.raw) return v('FAIL', 'AVAILABILITY_MISSING', { availability: null }, { path });
  if (!a.value) return v('FAIL', 'AVAILABILITY_INVALID', { availability: a.raw }, { path });
  const seen = c.leaf.platform?.available;
  const agrees = seen === undefined ? undefined : stockAgrees(a.value, seen);
  if (agrees === false) return v('FAIL', 'STOCK_CONTRADICTS_STORE', { availability: a.value, storefront: seen ? 'available' : 'unavailable' }, { path });
  const feed = c.rowComparable && c.row ? feedStockAgrees(a.value, c.row) : undefined;
  if (feed === false) return v('FAIL', 'STOCK_CONTRADICTS_FEED', { availability: a.value, feed: c.row!.availability ?? null }, { path });
  return v('PASS', 'AVAILABILITY_READABLE', { availability: a.value, parity: agrees ? 'matches storefront data' : feed ? 'matches feed' : 'not checked' }, { path });
}

// ---------- D ----------
function ruleVariantLink(c: Ctx): Verdict {
  if (c.leaf.single) return v('N/A', 'SINGLE_CONFIGURATION', { variants: 1 });
  if (c.leaf.single === undefined) return v('UNKNOWN', 'VARIANTS_UNCLEAR', { note: 'Could not confirm whether this item has more than one option.' });
  const p = c.primary;
  if (p.state !== 'found') return missing(c, 'NO_VARIANT_GROUP');
  const groups = p.group ? [p.group] : [];
  if (!groups.length) return missing(c, 'NO_VARIANT_GROUP', { type: p.node.types.join(', ') });
  const node = c.leaf.node, members = p.state === 'found' ? p.members : [];
  if (!node || !members.includes(node)) return missing(c, 'VARIANT_NOT_IN_GROUP');
  const gid = propStr(p.group, 'productGroupID') ?? propStr(node, 'inProductGroupWithID');
  if (!gid) return v('FAIL', 'GROUP_ID_MISSING');
  const unique = ['sku', 'gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14', 'mpn', 'productID'].find((k) => { const x = propStr(node, k); return x && !isPlaceholder(x) && members.filter((m) => propStr(m, k) === x).length === 1; }) ?? (node.id ? '@id' : undefined);
  if (!unique) return v('FAIL', 'VARIANT_KEY_NOT_UNIQUE', { group_id: gid });
  const own = (n: GNode) => [propStr(n, 'url'), ...propNodes(c.facts.graph, n, 'offers').map((o) => propStr(o, 'url'))].flatMap((u) => (u ? [urlKey(u)] : []));
  const parentKeys = new Set([c.facts.url, c.facts.canonical, propStr(p.group, 'url')].flatMap((u) => (u ? [urlKey(u, { selectors: false })] : [])));
  const others = new Set(members.filter((m) => m !== node).flatMap(own));
  const url = own(node).find((u) => u && !parentKeys.has(u) && !others.has(u));
  if (!url && !c.leaf.platform) return v('FAIL', 'VARIANT_SELECTOR_MISSING', { group_id: gid, item_key: unique });
  return v('PASS', 'VARIANT_LINKED', { group_id: gid, item_key: unique, selector: url ? 'variant URL' : 'platform variant ID' });
}

function ruleAttributes(c: Ctx): Verdict {
  if (c.leaf.single) return v('N/A', 'SINGLE_CONFIGURATION', { variants: 1 });
  if (c.leaf.single === undefined) return v('UNKNOWN', 'VARIANTS_UNCLEAR');
  const p = c.primary, group = p.state === 'found' ? p.group ?? c.leaf.parent : undefined, members = p.state === 'found' ? p.members : [];
  const variesBy = propStrs(group, 'variesBy').map((s) => stripSchema(s)), names = c.facts.product?.optionNames ?? [];
  const has = (n: GNode | undefined, d: Dimension) => (n?.props.get(d) ?? []).map((x) => (typeof x === 'string' ? x : isNode(x) ? propStr(x, 'name') ?? '' : '')).find((s) => s.trim() && !isPlaceholder(s));
  const varying = (d: Dimension) => variesBy.some((x) => toDimension(x) === d) || names.some((n) => toDimension(n) === d) || new Set(members.map((m) => has(m, d)?.toLowerCase())).size > 1;
  const relevant = DIMENSION_NAMES.filter((d) => varying(d) || members.some((m) => has(m, d)));
  if (!relevant.length) return variesBy.length || names.length ? v('N/A', 'OTHER_DIMENSIONS_ONLY', { dimensions: [...new Set([...variesBy, ...names])].join(', ') }) : v('UNKNOWN', 'DIMENSIONS_UNCLEAR');
  const observed: Obs = {}, gaps: string[] = [];
  for (const d of relevant) {
    const value = has(c.leaf.node, d) ?? (varying(d) ? undefined : has(group, d));
    observed[d] = value ?? null;
    if (!value) gaps.push(d);
  }
  return gaps.length ? missing(c, 'ATTRIBUTES_MISSING', { ...observed, missing: gaps.join(', ') }) : v('PASS', 'ATTRIBUTES_PRESENT', observed);
}

// ---------- E ----------
/** Organizations that clearly speak for this storefront. */
function collectOrgs(pages: PageFacts[]): { graph: Graph; node: GNode }[] {
  const TYPES = ['Organization', 'OnlineStore', 'OnlineBusiness', 'Store', 'LocalBusiness', 'Corporation'];
  const out = new Map<GNode, { graph: Graph; node: GNode }>();
  for (const f of pages) {
    const origin = new URL(f.url).origin;
    const orgs = f.graph.nodes.filter((n) => isType(n, ...TYPES) && ![...n.via].some((x) => ['brand', 'manufacturer', 'provider', 'shippingOrigin'].includes(x)));
    for (const n of orgs) {
      const url = propStr(n, 'url') ?? n.id;
      let own: boolean | undefined;
      try { own = url ? new URL(url, f.url).origin === origin : undefined; } catch { own = undefined; }
      // Without a URL, a lone organization on the store's own page is still unambiguous.
      if (own || (own === undefined && orgs.length === 1)) out.set(n, { graph: f.graph, node: n });
    }
  }
  return [...out.values()];
}

/** An offer sold by someone else must not inherit this store's policies. */
function orgsFor(f: PageFacts, offer: GNode | undefined, orgs: { graph: Graph; node: GNode }[], look: (id: string) => GNode | undefined) {
  const sellers = propNodes(f.graph, offer, 'seller', look), origin = new URL(f.url).origin;
  const foreign = sellers.some((s) => { try { const u = propStr(s, 'url'); return !!u && new URL(u, f.url).origin !== origin; } catch { return false; } });
  const own = sellers.map((node) => ({ graph: f.graph, node }));
  return foreign ? own : [...own, ...orgs.filter((o) => !sellers.includes(o.node))];
}

function policy(c: Ctx, e: ScanEvidence, run: (offer: GNode | undefined) => PolicyVerdict | undefined, key: string, absentReason: string): Verdict {
  const o = c.leaf.offer;
  if (o.state === 'absent') return missing(c, 'OFFER_MISSING');
  if (o.state === 'ambiguous' && o.offers.some((x) => x.props.has(key))) return v('UNKNOWN', 'OFFER_NOT_VARIANT_SPECIFIC');
  const r = run(o.state === 'bound' ? o.offers[0] : undefined);
  if (r && (r.status !== 'FAIL' || r.reason === 'SHIPPING_NOT_OFFERED_TO_COUNTRY' && r.observed.source === 'offer')) return v(r.status, r.reason, r.observed);
  if (!e.sitePagesInspected) return v('UNKNOWN', 'POLICY_PAGES_NOT_INSPECTED', { note: 'Store or policy pages could not be read, so a store-wide policy may exist.' });
  return r ? v(r.status, r.reason, r.observed) : v('FAIL', absentReason, { note: 'No structured terms on the offer, homepage or linked policy pages that were read.' });
}

// ---------- G ----------
function ruleBuyKey(c: Ctx): Verdict {
  const { platform, product, signals } = c.facts;
  if (platform === 'unknown') {
    const some = Object.values(signals).some((s) => s.asset || s.form);
    return v('UNKNOWN', 'PLATFORM_NOT_CONFIRMED', { signals: some ? 'mixed or incomplete' : 'none recognised' });
  }
  const id = c.leaf.platform?.id;
  if (platform === 'shopify') return id ? v('PASS', 'BUY_ROUTE_KEY_FOUND', { platform, variant_id: id, source: product!.source }, { path: product!.source }) : v('FAIL', 'VARIANT_ID_MISSING', { platform });
  if (id) return v('PASS', 'BUY_ROUTE_KEY_FOUND', { platform, [product!.variable ? 'variation_id' : 'product_id']: id, source: product!.source }, { path: product!.source });
  return v('FAIL', product?.variable ? 'ONLY_PARENT_ID' : 'VARIANT_ID_MISSING', { platform, parent_id: product?.parentId ?? null });
}

function ruleHandoff(c: Ctx, stock: Verdict): Verdict {
  const { platform } = c.facts, id = c.leaf.platform?.id;
  const o = boundOffer(c.leaf), a: Availability | undefined = o ? readAvailability(o).value : undefined, seen = c.leaf.platform?.available;
  const manual: Obs = c.facts.manualPath ? { manual_path: 'add-to-cart form observed' } : {};
  if (stock.reason.startsWith('STOCK_CONTRADICTS') || stock.reason === 'MULTIPLE_OFFERS') return v('UNKNOWN', 'ELIGIBILITY_AMBIGUOUS', { markup: a ?? null, storefront: seen === undefined ? null : seen ? 'available' : 'unavailable' });
  if ((a && (isUnavailable(a) || a === 'InStoreOnly')) || (!a && seen === false)) return v('N/A', 'NOT_BUYABLE', { availability: a ?? 'unavailable on storefront' });
  if (platform === 'unknown') return v('UNKNOWN', 'PLATFORM_NOT_CONFIRMED', manual);
  if (!id) return v('UNKNOWN', 'BUY_ROUTE_KEY_MISSING', manual);
  if (!a && seen === undefined) return v('UNKNOWN', 'ELIGIBILITY_AMBIGUOUS', manual);
  const note = 'Route shape checked; checkout not run.';
  if (platform === 'shopify') return /^[1-9]\d*$/.test(id) ? v('PASS', 'HANDOFF_SHAPE_VALID', { route: '/buy/{variant_id}:1', note }) : v('UNKNOWN', 'BUY_ROUTE_KEY_MISSING', manual);
  const links = c.facts.checkoutLinks.map((h) => matchCheckoutLink(h, { id, sku: c.leaf.platform?.sku ?? propStr(c.leaf.node, 'sku') }).state);
  if (links.includes('match')) return v('PASS', 'HANDOFF_ADVERTISED', { route: '/checkout-link/?products={id}:1', note });
  if (links.includes('malformed')) return v('FAIL', 'HANDOFF_MALFORMED', { route: '/checkout-link/ link with invalid products value' });
  if (links.includes('unsupported')) return v('UNKNOWN', 'HANDOFF_UNSUPPORTED_PARAMS', { note: 'The link carries coupons or extra data, so it was not credited.' });
  return v('UNKNOWN', 'HANDOFF_NOT_PUBLISHED', manual);
}

// ---------- F ----------
function evaluateFeed(e: ScanEvidence, rows: { price: boolean; stock: boolean; key: string }[], sampled: number, emit: (r: string, u: string, s: Status, c: string, p: string, ev: Evidence) => void) {
  const put = (r: string, s: Status, c: string, observed: Obs = {}) => emit(r, 'store', s, c, e.feed.state === 'read' ? e.feed.feed.kind : 'none', { observed });
  const f = e.feed;
  if (f.state !== 'read' || f.feed.validRows === 0) {
    if (f.state === 'none') put('F1', 'UNKNOWN', 'NO_PUBLIC_FEED', { note: 'No public feed was supplied or linked. Private feeds are not checked.' });
    else if (f.state === 'missing') put('F1', 'FAIL', 'FEED_NOT_FOUND');
    else if (f.state === 'unavailable') put('F1', 'UNKNOWN', f.reason);
    else if (f.supplied) put('F1', 'FAIL', 'FEED_INVALID', { format: f.feed.kind, rows: f.feed.rows.length, valid_rows: 0 });
    else put('F1', 'UNKNOWN', 'NO_PUBLIC_FEED', { note: 'A linked file was not a readable merchant feed.' });
    put('F2', 'UNKNOWN', 'NO_USABLE_FEED');
    return;
  }
  put('F1', 'PASS', 'FEED_VALID', { format: f.feed.kind, rows: f.feed.rows.length, valid_rows: f.feed.validRows });
  const compared = [...rows].sort((a, b) => (a.key < b.key ? -1 : 1)).slice(0, LIMITS.feedCompareRows);
  const matching = compared.filter((r) => r.price && r.stock).length;
  const age = f.feed.contentTimestamp ? e.now - Date.parse(f.feed.contentTimestamp) : undefined;
  const timestamp = age === undefined ? 'missing' : age < -LIMITS.feedFutureSkewMs ? 'in the future' : age > LIMITS.feedFreshMs ? 'stale' : 'fresh';
  const observed: Obs = { timestamp, generated_at: f.feed.contentTimestamp, rows_compared: compared.length, rows_matching: matching };
  if (matching < compared.length) put('F2', 'FAIL', 'FEED_MISMATCH', observed);
  else if (timestamp === 'stale') put('F2', 'FAIL', 'FEED_STALE', observed);
  else if (timestamp === 'missing') put('F2', 'UNKNOWN', 'FEED_NO_TIMESTAMP', observed);
  else if (timestamp === 'in the future') put('F2', 'UNKNOWN', 'FEED_FUTURE_TIMESTAMP', observed);
  else if (compared.length < Math.min(LIMITS.feedMinRows, Math.max(1, sampled))) put('F2', 'UNKNOWN', 'FEED_TOO_FEW_MATCHES', observed);
  else put('F2', 'PASS', 'FEED_FRESH_AND_MATCHING', observed);
}
