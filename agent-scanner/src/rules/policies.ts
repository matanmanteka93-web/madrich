import { propNodes, propStr, propStrs, stripSchema, unresolvedRefs, type GNode, type Graph } from '../extract/graph';
import { isCurrency, isDecimal } from '../extract/money';
import { countries } from './offer';

type Lookup = (id: string) => GNode | undefined;
type Obs = Record<string, string | number | boolean | null>;
export interface PolicyVerdict { status: 'PASS' | 'FAIL' | 'UNKNOWN'; reason: string; observed: Obs }

// ---------- shipping ----------
const UNITS: Record<string, string> = { DAY: 'days', D: 'days', HUR: 'hours', H: 'hours', WEE: 'weeks', MON: 'months' };

function readRate(g: Graph, n: GNode, look: Lookup): string | undefined {
  for (const r of propNodes(g, n, 'shippingRate', look)) {
    const v = propStr(r, 'value') ?? propStr(r, 'maxValue') ?? propStr(r, 'minValue'), c = propStr(r, 'currency');
    if (v && isDecimal(v) && isCurrency(c)) return `${v} ${c}`;
  }
  return undefined;
}
function readQuantity(g: Graph, q: GNode, look: Lookup): string | undefined {
  const inner = propNodes(g, q, 'duration', look)[0];
  if (inner) return readQuantity(g, inner, look);
  const iso = propStr(q, 'duration')?.match(/^P(?:(\d+)D)?(?:T(\d+)H)?$/);
  if (iso && (iso[1] || iso[2])) return iso[1] ? `${iso[1]} days` : `${iso[2]} hours`;
  const unit = UNITS[(propStr(q, 'unitCode') ?? '').toUpperCase()];
  const num = (k: string) => { const s = propStr(q, k); return s === undefined ? undefined : isDecimal(s) ? Number(s) : NaN; };
  const min = num('minValue'), max = num('maxValue'), value = num('value');
  if (!unit || [min, max, value].some((x) => Number.isNaN(x))) return undefined;
  if (min !== undefined && max !== undefined) return min <= max ? `${min}–${max} ${unit}` : undefined;
  const point = value ?? max ?? min;
  return point === undefined ? undefined : `${point} ${unit}`;
}
function readTime(g: Graph, n: GNode, look: Lookup): string | undefined {
  const holders = [n, ...propNodes(g, n, 'deliveryTime', look)];
  for (const h of holders) for (const key of ['transitTime', 'handlingTime']) for (const q of propNodes(g, h, key, look)) {
    const t = readQuantity(g, q, look);
    if (t) return `${key === 'transitTime' ? 'transit' : 'handling'} ${t}`;
  }
  return undefined;
}

interface ShipRule { countries: string[]; rate?: string; time?: string; forbidden: boolean; conditional: boolean }
function shipRules(g: Graph, nodes: GNode[], look: Lookup, inherited?: string): ShipRule[] {
  return nodes.map((n) => ({
    countries: [...new Set(propNodes(g, n, 'shippingDestination', look).flatMap((d) => countries(d, 'addressCountry')))].sort(),
    rate: readRate(g, n, look), time: readTime(g, n, look) ?? inherited,
    forbidden: propStr(n, 'doesNotShip')?.toLowerCase().endsWith('true') ?? false,
    conditional: ['orderValue', 'weight', 'numItems', 'seasonalOverride'].some((k) => n.props.has(k)),
  }));
}

function judgeShipping(rules: ShipRule[], source: string, country?: string): PolicyVerdict {
  const usable = rules.filter((r) => !r.forbidden && r.countries.length && (r.rate || r.time));
  const inScope = country ? usable.filter((r) => r.countries.includes(country)) : usable;
  const unconditionalBan = country ? rules.some((r) => r.forbidden && !r.conditional && r.countries.includes(country)) : false;
  const forbidden = [...new Set(rules.filter((r) => r.forbidden).flatMap((r) => r.countries))].sort();
  const hit = unconditionalBan ? undefined : inScope[0];
  if (hit) return { status: 'PASS', reason: 'SHIPPING_STRUCTURED', observed: { source, destination: country ?? [...new Set(inScope.flatMap((r) => r.countries))].sort().join(', '), rate: hit.rate ?? 'not stated in markup', window: hit.time ?? 'not stated in markup' } };
  if (country && forbidden.includes(country)) return { status: 'FAIL', reason: 'SHIPPING_NOT_OFFERED_TO_COUNTRY', observed: { source, destination: country, does_not_ship: true } };
  if (country && usable.length) return { status: 'FAIL', reason: 'SHIPPING_COUNTRY_NOT_COVERED', observed: { source, destination: country, covered: [...new Set(usable.flatMap((r) => r.countries))].sort().join(', ') } };
  return {
    status: 'FAIL', reason: 'SHIPPING_INCOMPLETE',
    observed: { source, destination: [...new Set(rules.flatMap((r) => r.countries))].sort().join(', ') || null, rate: rules.find((r) => r.rate)?.rate ?? null, window: rules.find((r) => r.time)?.time ?? null },
  };
}

export function evaluateShipping(g: Graph, offer: GNode | undefined, orgs: { graph: Graph; node: GNode }[], look: Lookup, country?: string): PolicyVerdict | undefined {
  const details = propNodes(g, offer, 'shippingDetails', look);
  if (unresolvedRefs(g, offer, 'shippingDetails', look).length && !details.length) return { status: 'UNKNOWN', reason: 'POLICY_REFERENCE_UNRESOLVED', observed: { source: 'offer' } };
  const own = details.length ? judgeShipping(shipRules(g, details, look), 'offer', country) : undefined;
  // The offer's own answer wins when it is positive or explicitly forbids the country.
  if (own && (own.status === 'PASS' || own.reason === 'SHIPPING_NOT_OFFERED_TO_COUNTRY')) return own;
  let store: PolicyVerdict | undefined;
  for (const { graph, node } of orgs) {
    for (const s of propNodes(graph, node, 'hasShippingService', look)) {
      const conditions = propNodes(graph, s, 'shippingConditions', look);
      if (!conditions.length) continue;
      const v = judgeShipping(shipRules(graph, conditions, look, readTime(graph, s, look)), 'organization', country);
      if (v.status === 'PASS') return v;
      store ??= v;
    }
  }
  return own ?? store;
}

// ---------- returns ----------
const CATEGORIES = ['MerchantReturnFiniteReturnWindow', 'MerchantReturnUnlimitedWindow', 'MerchantReturnNotPermitted'];
interface ReturnRule { countries: string[]; category?: string; days?: string; valid: boolean; fees: string; method: string }

const readReturn = (n: GNode): ReturnRule => {
  const cs = countries(n, 'applicableCountry');
  const category = propStrs(n, 'returnPolicyCategory').map(stripSchema).find((c) => CATEGORIES.includes(c));
  const days = propStr(n, 'merchantReturnDays');
  const valid = cs.length > 0 && !!category && (category !== CATEGORIES[0] || /^\d{1,5}$/.test(days?.trim() ?? ''));
  const list = (k: string) => propStrs(n, k).map(stripSchema).join(', ') || 'not stated in markup';
  return { countries: cs, category, days: days?.trim(), valid, fees: list('returnFees'), method: list('returnMethod') };
};

function judgeReturns(rules: ReturnRule[], source: string, country?: string): PolicyVerdict {
  const valid = rules.filter((r) => r.valid && (!country || r.countries.includes(country)));
  const terms = new Map<string, Set<string>>();
  for (const r of valid) for (const c of country ? [country] : r.countries) terms.set(c, (terms.get(c) ?? new Set()).add(`${r.category}|${r.category === CATEGORIES[0] ? Number(r.days) : ''}`));
  const clash = [...terms].find(([, t]) => t.size > 1);
  if (clash) return { status: 'UNKNOWN', reason: 'RETURNS_CONFLICT', observed: { source, country: clash[0] } };
  const r = valid[0];
  if (r) return { status: 'PASS', reason: 'RETURNS_STRUCTURED', observed: { source, country: country ?? [...terms.keys()].sort().join(', '), category: r.category!, ...(r.category === CATEGORIES[0] ? { days: Number(r.days) } : {}), fees: r.fees, method: r.method } };
  const covered = [...new Set(rules.filter((x) => x.valid).flatMap((x) => x.countries))].sort();
  if (country && covered.length) return { status: 'FAIL', reason: 'RETURNS_COUNTRY_NOT_COVERED', observed: { source, country, covered: covered.join(', ') } };
  const first = rules[0];
  return { status: 'FAIL', reason: 'RETURNS_INCOMPLETE', observed: { source, country: first?.countries.join(', ') || null, category: first?.category ?? null, days: first?.days ?? null } };
}

export function evaluateReturns(g: Graph, offer: GNode | undefined, product: GNode | undefined, orgs: { graph: Graph; node: GNode }[], look: Lookup, country?: string): PolicyVerdict | undefined {
  const key = 'hasMerchantReturnPolicy';
  let ownNodes = propNodes(g, offer, key, look), holder = offer;
  if (!ownNodes.length && !unresolvedRefs(g, offer, key, look).length) { ownNodes = propNodes(g, product, key, look); holder = product; }
  if (!ownNodes.length && unresolvedRefs(g, holder, key, look).length) return { status: 'UNKNOWN', reason: 'POLICY_REFERENCE_UNRESOLVED', observed: { source: 'offer' } };
  const own = ownNodes.length ? judgeReturns(ownNodes.map(readReturn), 'offer', country) : undefined;
  if (own && own.status !== 'FAIL') return own;
  const storeNodes = [...new Set(orgs.flatMap(({ graph, node }) => propNodes(graph, node, key, look)))];
  const store = storeNodes.length ? judgeReturns(storeNodes.map(readReturn), 'organization', country) : undefined;
  return store && store.status !== 'FAIL' ? store : own ?? store;
}
