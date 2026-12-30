import { normFeedAvailability, type FeedRow } from '../extract/feed';
import { isNode, isType, propNodes, propStr, propStrs, stripSchema, type GNode, type Graph } from '../extract/graph';
import type { Leaf } from '../extract/leaves';
import { isCurrency, isDecimal, type Money } from '../extract/money';

export type PriceRead = { ok: true; money: Money; from: string } | { ok: false; reason: string; observed: Record<string, string | null> };

const expired = (v: string | undefined, now: number) => { if (!v) return false; const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? `${v.trim()}T23:59:59Z` : v); return !Number.isNaN(t) && t < now; };
const future = (v: string | undefined, now: number) => { if (!v) return false; const t = Date.parse(v); return !Number.isNaN(t) && t > now; };

export function readPrice(graph: Graph, offer: GNode, now: number): PriceRead {
  const price = propStr(offer, 'price'), currency = propStr(offer, 'priceCurrency');
  if (price !== undefined || currency !== undefined) {
    const observed = { price: price ?? null, currency: currency ?? null };
    if (price === undefined) { /* currency alone: a specification may still carry the full pair */ }
    else if (!isDecimal(price)) return { ok: false, reason: 'PRICE_INVALID', observed };
    else if (!currency) return { ok: false, reason: 'CURRENCY_MISSING', observed };
    else if (!isCurrency(currency)) return { ok: false, reason: 'CURRENCY_INVALID', observed };
    else if (expired(propStr(offer, 'priceValidUntil') ?? propStr(offer, 'validThrough'), now)) return { ok: false, reason: 'PRICE_EXPIRED', observed: { ...observed, valid_until: propStr(offer, 'priceValidUntil') ?? propStr(offer, 'validThrough') ?? null } };
    else return { ok: true, money: { amount: price.trim(), currency }, from: 'Offer.price' };
  }
  const specs = propNodes(graph, offer, 'priceSpecification')
    .filter((s) => isType(s, 'UnitPriceSpecification', 'PriceSpecification') && !/(ListPrice|StrikethroughPrice|MSRP|SRP|RegularPrice)$/.test(propStr(s, 'priceType') ?? ''))
    .filter((s) => !expired(propStr(s, 'validThrough'), now) && !future(propStr(s, 'validFrom'), now))
    // Member-only and per-unit reference prices are not what an anonymous buyer pays.
    .filter((s) => !s.props.has('validForMemberTier') && !s.props.has('referenceQuantity'));
  if (specs.length > 1) return { ok: false, reason: 'PRICE_AMBIGUOUS', observed: { active_specifications: String(specs.length) } };
  const s = specs[0];
  if (!s) return { ok: false, reason: 'PRICE_MISSING', observed: { price: null, currency: currency ?? null } };
  const amount = propStr(s, 'price'), cur = propStr(s, 'priceCurrency');
  if (!amount && (s.props.has('minPrice') || s.props.has('maxPrice'))) return { ok: false, reason: 'PRICE_RANGE_ONLY', observed: { price: null } };
  if (!amount || !isDecimal(amount)) return { ok: false, reason: 'PRICE_INVALID', observed: { price: amount ?? null } };
  if (!isCurrency(cur)) return { ok: false, reason: cur ? 'CURRENCY_INVALID' : 'CURRENCY_MISSING', observed: { price: amount, currency: cur ?? null } };
  return { ok: true, money: { amount: amount.trim(), currency: cur }, from: 'UnitPriceSpecification' };
}

export const AVAILABILITY = ['InStock', 'OutOfStock', 'PreOrder', 'BackOrder', 'LimitedAvailability', 'SoldOut', 'Discontinued', 'InStoreOnly', 'OnlineOnly', 'PreSale'] as const;
export type Availability = (typeof AVAILABILITY)[number];
export function readAvailability(offer: GNode): { value?: Availability; raw?: string; conflict?: boolean } {
  const raws = propStrs(offer, 'availability').filter((s) => s.trim());
  const values = new Set(raws.map((r) => AVAILABILITY.find((a) => a.toLowerCase() === stripSchema(r).toLowerCase())));
  return { value: values.size === 1 ? [...values][0] : undefined, raw: raws[0], conflict: values.size > 1 };
}

const UNAVAILABLE = new Set<Availability>(['OutOfStock', 'SoldOut', 'Discontinued']);
const PURCHASABLE = new Set<Availability>(['InStock', 'LimitedAvailability', 'OnlineOnly']);
export const isUnavailable = (a: Availability) => UNAVAILABLE.has(a);

/** Undefined when the comparison is uncertain, e.g. backorder against a sold-out flag. */
export function stockAgrees(a: Availability, visible: boolean): boolean | undefined {
  if (PURCHASABLE.has(a)) return visible;
  if (UNAVAILABLE.has(a)) return !visible;
  return undefined;
}
export function feedStockAgrees(a: Availability, row: FeedRow): boolean | undefined {
  const f = normFeedAvailability(row.availability);
  if (!f) return undefined;
  const cls = UNAVAILABLE.has(a) ? 'out_of_stock' : a === 'BackOrder' ? 'backorder' : a === 'PreOrder' || a === 'PreSale' ? 'preorder' : 'in_stock';
  return cls === f;
}

export function feedPrice(row: FeedRow, now: number): Money | undefined {
  if (!row.salePrice) return row.price;
  if (!row.saleDates) return row.salePrice;
  const [from, to] = row.saleDates.split('/').map((d) => Date.parse(d));
  return from !== undefined && to !== undefined && from <= now && now <= to ? row.salePrice : row.price;
}

export const countries = (n: GNode | undefined, key: string): string[] => {
  const out = new Set<string>();
  for (const v of n?.props.get(key) ?? []) {
    const s = typeof v === 'string' ? v : isNode(v) ? propStr(v, 'name') : undefined;
    for (const c of (s ?? '').split(/[,\s]+/)) if (/^[A-Za-z]{2}$/.test(c)) out.add(c.toUpperCase());
  }
  return [...out].sort();
};

export const boundOffer = (l: Leaf): GNode | undefined => (l.offer.state === 'bound' && l.offer.offers.length === 1 ? l.offer.offers[0] : undefined);
