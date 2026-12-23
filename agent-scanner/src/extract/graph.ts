import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

/**
 * Local-only linked data graph. Contexts are never fetched and scripts are never evaluated:
 * only static JSON and Microdata attributes are read.
 */
export type GValue = string | GNode | { ref: string };
export interface GNode {
  id?: string;
  types: string[];
  props: Map<string, GValue[]>;
  syntax: 'json-ld' | 'microdata';
  path: string;
  /** Property names through which other nodes point here. */
  via: Set<string>;
}
export interface Graph { nodes: GNode[]; byId: Map<string, GNode> }
export interface GraphResult { graph: Graph; errors: string[]; unsupported: string[] }

const MAX_DEPTH = 64, MAX_NODES = 5_000;
const SCHEMA = /^(?:https?:\/\/(?:www\.)?schema\.org\/|schema:)/i;
export const stripSchema = (s: string) => s.trim().replace(SCHEMA, '');
export const isNode = (v: GValue | undefined): v is GNode => typeof v === 'object' && 'props' in v;

const absolute = (v: string, base: string) => { try { return new URL(v, base).href; } catch { return v; } };

export function extractGraph($: CheerioAPI, pageUrl: string): GraphResult {
  const errors = new Set<string>(), unsupported = new Set<string>();
  const graph: Graph = { nodes: [], byId: new Map() };
  const node = (syntax: GNode['syntax'], path: string, id?: string): GNode => {
    const existing = id ? graph.byId.get(id) : undefined;
    if (existing) return existing;
    const n: GNode = { id, types: [], props: new Map(), syntax, path, via: new Set() };
    if (graph.nodes.length >= MAX_NODES) { errors.add('GRAPH_TOO_LARGE'); return n; }
    graph.nodes.push(n);
    if (id) graph.byId.set(id, n);
    return n;
  };
  const add = (n: GNode, key: string, v: GValue) => {
    const list = n.props.get(key) ?? [];
    if (!list.some((x) => x === v)) list.push(v);
    n.props.set(key, list);
    if (isNode(v)) v.via.add(key);
  };

  const fromJson = (o: Record<string, unknown>, path: string, depth: number, schemaVocab: boolean): GNode | { ref: string } | undefined => {
    if (depth > MAX_DEPTH) { errors.add('GRAPH_TOO_LARGE'); return undefined; }
    const vocab = '@context' in o ? isSchemaContext(o['@context']) : schemaVocab;
    if (!vocab && '@context' in o) unsupported.add('jsonld-foreign-context');
    const id = typeof o['@id'] === 'string' ? absolute(o['@id'], pageUrl) : undefined;
    if (id && Object.keys(o).every((k) => k === '@id' || k === '@context')) return { ref: id };
    const n = node('json-ld', path, id);
    for (const t of [o['@type']].flat()) {
      if (typeof t !== 'string') continue;
      if (!vocab && !SCHEMA.test(t)) continue;
      const s = stripSchema(t);
      if (!n.types.includes(s)) n.types.push(s);
    }
    for (const [k, raw] of Object.entries(o)) {
      if (k === '@graph') { walk(raw, `${path}.@graph`, depth + 1, vocab); continue; }
      if (k.startsWith('@')) continue;
      if (!vocab && !SCHEMA.test(k)) continue;
      const key = stripSchema(k);
      const values = Array.isArray(raw) ? raw.flat(3) : [raw];
      values.forEach((v, i) => {
        if (v === null || v === undefined) return;
        if (typeof v === 'object') {
          const lit = (v as Record<string, unknown>)['@value'];
          if (typeof lit === 'string' || typeof lit === 'number' || typeof lit === 'boolean') { add(n, key, String(lit)); return; }
          const child = fromJson(v as Record<string, unknown>, `${path}.${key}${values.length > 1 ? `[${i}]` : ''}`, depth + 1, vocab);
          if (child) add(n, key, child);
        } else add(n, key, String(v));
      });
    }
    return n;
  };
  const walk = (v: unknown, path: string, depth: number, vocab: boolean): void => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1, vocab)); return; }
    if (v && typeof v === 'object') fromJson(v as Record<string, unknown>, path, depth, vocab);
  };

  $('script').each((i, el) => {
    if (!/^application\/ld\+json\b/i.test(($(el).attr('type') ?? '').trim())) return;
    const text = $(el).text().trim().replace(/^<!--|-->$/g, '').replace(/^\/\*\s*<!\[CDATA\[\s*\*\/|\/\*\s*\]\]>\s*\*\/$/g, '');
    if (!text) return;
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { errors.add('JSONLD_PARSE_ERROR'); return; }
    walk(parsed, `ld+json#${i}`, 0, false);
  });

  extractMicrodata($, pageUrl, node, add);

  // Late binding: references may point forward or across blocks.
  for (const n of graph.nodes) for (const [key, values] of n.props) for (const v of values) {
    if (typeof v === 'object' && !isNode(v)) graph.byId.get(v.ref)?.via.add(key);
  }
  if ($('[typeof][vocab], [vocab] [typeof], [typeof*="schema:"]').length) unsupported.add('rdfa');
  return { graph, errors: [...errors], unsupported: [...unsupported] };
}

function isSchemaContext(ctx: unknown): boolean {
  if (typeof ctx === 'string') return /^https?:\/\/(www\.)?schema\.org\/?/i.test(ctx.trim());
  if (Array.isArray(ctx)) return ctx.some(isSchemaContext);
  if (ctx && typeof ctx === 'object') return isSchemaContext((ctx as Record<string, unknown>)['@vocab']);
  return false;
}

function extractMicrodata(
  $: CheerioAPI, pageUrl: string,
  node: (s: 'microdata', path: string, id?: string) => GNode,
  add: (n: GNode, key: string, v: GValue) => void,
) {
  const memo = new Map<Element, GNode>();
  const item = (el: Element, path: string, depth: number): GNode => {
    const seen = memo.get(el);
    if (seen) return seen;
    const itemid = $(el).attr('itemid');
    const n = node('microdata', path, itemid ? absolute(itemid, pageUrl) : undefined);
    memo.set(el, n);
    for (const t of ($(el).attr('itemtype') ?? '').split(/\s+/)) if (SCHEMA.test(t)) n.types.push(stripSchema(t));
    if (depth > MAX_DEPTH) return n;
    const refs = ($(el).attr('itemref') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => $('[id]').filter((_, e) => $(e).attr('id') === id).get(0))
      .filter((e): e is Element => !!e);
    const queue: Element[] = [...$(el).children().get(), ...refs] as Element[];
    const visited = new Set<Element>([el]);
    for (let cur = queue.shift(); cur; cur = queue.shift()) {
      if (visited.has(cur)) continue;
      visited.add(cur);
      const scoped = $(cur).attr('itemscope') !== undefined;
      const names = ($(cur).attr('itemprop') ?? '').split(/\s+/).filter(Boolean);
      if (names.length) {
        const value: GValue = scoped ? item(cur, `${path}.${stripSchema(names[0]!)}`, depth + 1) : literal(cur);
        for (const name of names) add(n, stripSchema(name), value);
      }
      if (!scoped) queue.unshift(...($(cur).children().get() as Element[]));
    }
    return n;
  };
  const literal = (el: Element): string => {
    const e = $(el), url = (v?: string) => (v ? absolute(v, pageUrl) : '');
    if (e.attr('content') !== undefined) return e.attr('content')!.trim();
    switch (el.tagName.toLowerCase()) {
      case 'a': case 'area': case 'link': return url(e.attr('href'));
      case 'img': case 'audio': case 'embed': case 'iframe': case 'source': case 'track': case 'video': return url(e.attr('src'));
      case 'object': return url(e.attr('data'));
      case 'data': case 'meter': return e.attr('value') ?? '';
      case 'time': return e.attr('datetime') ?? e.text().trim();
      default: return e.text().trim();
    }
  };
  $('[itemscope]').each((i, el) => { if ($(el).attr('itemprop') === undefined) item(el as Element, `microdata#${i}`, 0); });
}

/** Resolves nodes for a property. `lookup` lets callers extend resolution to other pages fetched in this scan. */
export function propNodes(graph: Graph, n: GNode | undefined, key: string, lookup?: (id: string) => GNode | undefined): GNode[] {
  return (n?.props.get(key) ?? []).flatMap((v) => {
    if (typeof v === 'string') return [];
    if (isNode(v)) return [v];
    const hit = graph.byId.get(v.ref) ?? lookup?.(v.ref);
    return hit ? [hit] : [];
  });
}
export const unresolvedRefs = (graph: Graph, n: GNode | undefined, key: string, lookup?: (id: string) => GNode | undefined): string[] =>
  (n?.props.get(key) ?? []).flatMap((v) => (typeof v === 'object' && !isNode(v) && !graph.byId.get(v.ref) && !lookup?.(v.ref) ? [v.ref] : []));
export const propStrs = (n: GNode | undefined, key: string): string[] =>
  (n?.props.get(key) ?? []).flatMap((v) => (typeof v === 'string' ? [v] : isNode(v) ? [] : [v.ref]));
export const propStr = (n: GNode | undefined, key: string): string | undefined => propStrs(n, key).find((s) => s.trim() !== '');
export const isType = (n: GNode, ...types: string[]) => n.types.some((t) => types.includes(t));
