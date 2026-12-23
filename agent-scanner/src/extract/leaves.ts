import type { PlatformVariant } from '../adapters/types';
import { isVariantParam, urlKey } from '../sanitize';
import { isType, propNodes, propStr, type GNode } from './graph';
import type { PageFacts } from './page';
import type { Primary } from './primary';

export type OfferBinding = { state: 'bound'; offers: GNode[] } | { state: 'absent' } | { state: 'range' } | { state: 'ambiguous'; offers: GNode[] };

/** One purchasable configuration. Nothing on it may come from a sibling. */
export interface Leaf {
  key: string;
  url?: string;
  platform?: PlatformVariant;
  /** Product node that describes exactly this configuration. */
  node?: GNode;
  /** Shared parent: a ProductGroup, or a Product that covers several configurations. */
  parent?: GNode;
  offer: OfferBinding;
  /** true: evidenced single configuration; false: evidenced family; undefined: unclear. */
  single?: boolean;
  isDefault: boolean;
}

interface Unit { node?: GNode; parent?: GNode; offers: GNode[]; range: boolean; whole: boolean }

const isOffer = (n: GNode) => isType(n, 'Offer', 'OfferForPurchase') || (!isType(n, 'AggregateOffer') && (n.props.has('price') || n.props.has('priceSpecification')));

function concreteOffers(f: PageFacts, n: GNode): { offers: GNode[]; range: boolean } {
  const all = propNodes(f.graph, n, 'offers');
  const agg = all.filter((o) => isType(o, 'AggregateOffer'));
  const offers = [...new Set([...all.filter(isOffer), ...agg.flatMap((a) => propNodes(f.graph, a, 'offers').filter(isOffer))])];
  return { offers, range: !offers.length && agg.length > 0 };
}

const selectorParams = (u?: string) => { try { return u ? Object.fromEntries([...new URL(u).searchParams].filter(([k]) => isVariantParam(k))) : {}; } catch { return {}; } };
const unitUrls = (u: Unit) => [propStr(u.node, 'url'), u.node?.id, ...u.offers.flatMap((o) => [propStr(o, 'url'), o.id])].filter((x): x is string => !!x);
const unitSku = (u: Unit) => propStr(u.node, 'sku') ?? u.offers.map((o) => propStr(o, 'sku')).find(Boolean);

function units(f: PageFacts, p: Primary): Unit[] {
  if (p.state !== 'found') return [];
  if (p.group) return p.members.map((m) => ({ node: m, parent: p.group, ...concreteOffers(f, m), whole: false }));
  const { offers, range } = concreteOffers(f, p.node);
  if (offers.length <= 1) return [{ node: p.node, offers, range, whole: true }];
  // Several offers on one Product: split only when each names its own configuration.
  const byKey = new Map<string, Unit>();
  for (const o of offers) {
    const item = propNodes(f.graph, o, 'itemOffered')[0];
    const u: Unit = { node: item, parent: p.node, offers: [o], range: false, whole: false };
    const sel = unitUrls(u).map(selectorParams).find((s) => Object.keys(s).length);
    const key = sel ? JSON.stringify(sel) : unitSku(u);
    if (!key) return [{ node: p.node, offers, range: false, whole: true }];
    const prev = byKey.get(key);
    if (prev) prev.offers.push(o); else byKey.set(key, u);
  }
  if (byKey.size === 1) return [{ node: p.node, offers, range: false, whole: true }];
  return [...byKey.values()];
}

function matches(u: Unit, v: PlatformVariant, all: PlatformVariant[]): boolean {
  for (const s of unitUrls(u).map(selectorParams)) {
    const id = s.variant ?? s.variation_id;
    if (id) return id === v.id;
    const want = Object.entries(v.selector).filter(([k]) => k.startsWith('attribute_'));
    if (Object.keys(s).length && want.length) return want.length === Object.keys(s).length && want.every(([k, x]) => s[k]?.toLowerCase() === x.toLowerCase());
  }
  const sku = unitSku(u);
  if (!sku) return false;
  return sku === v.id || (sku === v.sku && all.filter((x) => x.sku === sku).length === 1);
}

export function selectorUrl(base: string, v: PlatformVariant): string {
  const u = new URL(base);
  u.search = ''; u.hash = '';
  for (const [k, x] of Object.entries(v.selector)) u.searchParams.set(k, x);
  return u.href;
}

export function buildLeaves(f: PageFacts, primary: Primary): Leaf[] {
  const us = units(f, primary), pp = f.product, pv = pp?.variants ?? [];
  const base = f.canonical ?? f.url;
  const bind = (u: Unit): OfferBinding => (u.offers.length ? { state: 'bound', offers: u.offers } : u.range ? { state: 'range' } : { state: 'absent' });

  if (pv.length) {
    const only = pv.length === 1 && !pp!.variable;
    const single = pp!.complete ? pv.length === 1 : pp!.variable ? false : undefined;
    const loose = us.filter((u) => !pv.some((v) => matches(u, v, pv)));
    return pv.map((v) => {
      const own = only && us.length === 1 ? us : us.filter((u) => matches(u, v, pv));
      const leaf: Leaf = { key: v.id, url: selectorUrl(base, v), platform: v, offer: { state: 'absent' }, single, isDefault: v.id === pp!.defaultId };
      const u = own[0];
      if (u) return { ...leaf, node: u.node, parent: u.parent, offer: own.length > 1 ? { state: 'ambiguous', offers: own.flatMap((x) => x.offers) } : bind(u) };
      if (loose.length) {
        const parent = loose[0]!.whole ? loose[0]!.node : loose[0]!.parent;
        const offers = loose.flatMap((x) => x.offers);
        return { ...leaf, parent, offer: offers.length ? { state: 'ambiguous', offers } : loose.some((x) => x.range) ? { state: 'range' } : { state: 'absent' } };
      }
      return { ...leaf, parent: us[0]?.parent ?? (us[0]?.whole ? us[0].node : undefined) };
    });
  }

  if (!us.length) return [{ key: 'default', url: base, offer: { state: 'absent' }, parent: primary.state === 'found' ? primary.node : undefined, single: pp?.variable ? false : undefined, isDefault: true }];
  return us.map((u, i) => {
    const urls = unitUrls(u), sel = urls.find((x) => Object.keys(selectorParams(x)).length);
    const key = u.whole ? 'default' : unitSku(u) ?? (sel ? Object.values(selectorParams(sel)).join('-') : undefined) ?? propStr(u.node, 'gtin13') ?? propStr(u.node, 'gtin') ?? urlKey(urls[0] ?? '') ?? `item-${i + 1}`;
    return { key, url: sel ?? propStr(u.node, 'url') ?? base, node: u.node, parent: u.parent, offer: bind(u), single: u.whole ? (pp?.variable ? false : undefined) : false, isDefault: u.whole };
  });
}

export function sampleLeaves(leaves: Leaf[], max: number): Leaf[] {
  const seen = new Set<string>();
  return [...leaves]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .filter((l) => !seen.has(l.key) && !!seen.add(l.key))
    .slice(0, max);
}
