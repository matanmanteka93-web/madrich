import { urlKey } from '../sanitize';
import { isType, propNodes, propStr, propStrs, type GNode } from './graph';
import type { PageFacts } from './page';

export type Primary =
  | { state: 'found'; node: GNode; group?: GNode; members: GNode[]; binding: string }
  | { state: 'none' }
  | { state: 'unknown'; reason: 'PRIMARY_AMBIGUOUS' | 'UNSUPPORTED_SYNTAX' | 'MARKUP_TOO_LARGE' };

const PRODUCT_TYPES = ['Product', 'IndividualProduct', 'ProductModel', 'SomeProducts'];
const isProduct = (n: GNode) => isType(n, ...PRODUCT_TYPES);
const isGroup = (n: GNode) => isType(n, 'ProductGroup');
/** Products reached only through these properties are context, not the subject of the page. */
const SECONDARY = ['isRelatedTo', 'isSimilarTo', 'isAccessoryOrSparePartFor', 'isConsumableFor', 'itemListElement', 'item', 'itemOffered', 'itemReviewed', 'about'];

const normName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\u00a0]+/g, ' ').replace(/[’‘]/g, "'").trim();

function membersOf(f: PageFacts, group: GNode): GNode[] {
  const gid = propStr(group, 'productGroupID');
  const out = new Set(propNodes(f.graph, group, 'hasVariant').filter(isProduct));
  for (const n of f.graph.nodes) {
    if (!isProduct(n) || n === group) continue;
    if (propNodes(f.graph, n, 'isVariantOf').includes(group)) out.add(n);
    else if (gid && (propStr(n, 'inProductGroupWithID') === gid || propNodes(f.graph, n, 'isVariantOf').some((g) => propStr(g, 'productGroupID') === gid))) out.add(n);
  }
  return [...out];
}

export function bindPrimary(f: PageFacts): Primary {
  const { graph } = f;
  const groups = graph.nodes.filter(isGroup), products = graph.nodes.filter((n) => isProduct(n) && !isGroup(n));
  const memberToGroup = new Map<GNode, GNode>();
  for (const g of groups) for (const m of membersOf(f, g)) if (!memberToGroup.has(m)) memberToGroup.set(m, g);
  const secondary = (n: GNode) => n.via.size > 0 && [...n.via].every((v) => SECONDARY.includes(v));
  const candidates = [...new Set([...groups, ...products].map((n) => memberToGroup.get(n) ?? n))].filter((n) => !secondary(n));

  if (!candidates.length) {
    if (f.errors.includes('GRAPH_TOO_LARGE')) return { state: 'unknown', reason: 'MARKUP_TOO_LARGE' };
    return f.unsupported.length ? { state: 'unknown', reason: 'UNSUPPORTED_SYNTAX' } : { state: 'none' };
  }

  const pageKeys = new Set([f.url, f.canonical].flatMap((u) => (u ? [urlKey(u, { selectors: false })] : [])));
  const pointsHere = (v?: string) => !!v && pageKeys.has(urlKey(v, { selectors: false }));
  const steps: [string, (n: GNode) => boolean][] = [
    ['mainEntity', (n) => n.via.has('mainEntity') || propStrs(n, 'mainEntityOfPage').some(pointsHere) || propNodes(graph, n, 'mainEntityOfPage').some((p) => pointsHere(p.id) || pointsHere(propStr(p, 'url')))],
    ['url', (n) => pointsHere(propStr(n, 'url')) || pointsHere(n.id) || [n, ...(isGroup(n) ? membersOf(f, n) : [])].some((x) => pointsHere(propStr(x, 'url')) || propNodes(graph, x, 'offers').some((o) => pointsHere(propStr(o, 'url'))))],
    ['name', (n) => { const name = normName(propStr(n, 'name') ?? ''); return !!name && f.titles.some((t) => { const x = normName(t); return x === name || (x.startsWith(name) && /^\s*[-–—|·•:]/.test(x.slice(name.length))); }); }],
  ];
  for (const [binding, hit] of steps) {
    const hits = candidates.filter(hit);
    if (!hits.length) continue;
    const pick = hits.length === 1 ? hits[0]! : agree(hits);
    if (!pick) return { state: 'unknown', reason: 'PRIMARY_AMBIGUOUS' };
    const members = isGroup(pick) ? membersOf(f, pick) : [];
    return { state: 'found', node: pick, group: isGroup(pick) ? pick : undefined, members, binding };
  }
  return { state: 'unknown', reason: 'PRIMARY_AMBIGUOUS' };
}

/** Themes and apps often emit the same product twice. Accept that only when the copies do not contradict each other. */
function agree(nodes: GNode[]): GNode | undefined {
  const distinct = (key: string) => new Set(nodes.map((n) => propStr(n, key)).filter((v): v is string => !!v).map(normName)).size;
  if (distinct('name') > 1 || distinct('sku') > 1 || distinct('gtin13') > 1 || distinct('productGroupID') > 1) return undefined;
  const rank = (n: GNode) => (isGroup(n) ? 0 : 1) * 4 + (n.props.has('offers') || n.props.has('hasVariant') ? 0 : 1) * 2 + (n.syntax === 'json-ld' ? 0 : 1);
  return [...nodes].sort((a, b) => rank(a) - rank(b))[0];
}
