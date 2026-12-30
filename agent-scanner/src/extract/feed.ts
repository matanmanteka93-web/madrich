import { load, type CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { parseFeedPrice, type Money } from './money';

export interface FeedRow {
  index: number;
  id?: string; title?: string; link?: string; price?: Money; salePrice?: Money; saleDates?: string;
  availability?: string; gtin?: string; mpn?: string; brand?: string;
  identifierExists?: boolean; market?: string;
}
export interface ParsedFeed {
  kind: 'rss' | 'atom' | 'csv' | 'tsv' | 'unsupported';
  rows: FeedRow[]; validRows: number; contentTimestamp: string | null; language?: string;
}

const AVAILABILITY = new Set(['in_stock', 'out_of_stock', 'preorder', 'backorder']);
export const normFeedAvailability = (v?: string) => {
  const n = v?.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const alias = n === 'pre_order' ? 'preorder' : n === 'back_order' ? 'backorder' : n;
  return alias && AVAILABILITY.has(alias) ? alias : undefined;
};
export const isValidRow = (r: FeedRow) => !!(r.id && r.title && r.link && /^https?:\/\//.test(r.link) && r.price && normFeedAvailability(r.availability));

export function parseFeed(body: string, contentType: string): ParsedFeed {
  const text = body.replace(/^\uFEFF/, '').trimStart();
  if (text.startsWith('<')) return parseXml(text);
  return parseDelimited(text, contentType);
}

const timestamp = (raw?: string) => { const t = raw ? Date.parse(raw.trim()) : NaN; return Number.isNaN(t) ? null : new Date(t).toISOString(); };

function finish(kind: ParsedFeed['kind'], rows: FeedRow[], contentTimestamp: string | null, language?: string): ParsedFeed {
  return { kind, rows, validRows: rows.filter(isValidRow).length, contentTimestamp, language };
}

function toRow(index: number, get: (name: string) => string | undefined): FeedRow {
  const v = (n: string) => get(n)?.trim() || undefined;
  const exists = v('identifier_exists')?.toLowerCase();
  const market = v('target_country') ?? v('feed_label') ?? v('country');
  return {
    index, id: v('id'), title: v('title'), link: v('link'), price: parseFeedPrice(v('price')), salePrice: parseFeedPrice(v('sale_price')),
    saleDates: v('sale_price_effective_date'), availability: v('availability'), gtin: v('gtin'), mpn: v('mpn'), brand: v('brand'),
    identifierExists: exists === undefined ? undefined : !['no', 'false'].includes(exists),
    market: market && /^[A-Za-z]{2}$/.test(market) ? market.toUpperCase() : undefined,
  };
}

function parseXml(xml: string): ParsedFeed {
  // htmlparser2 never resolves DTD entities or external resources.
  const $: CheerioAPI = load(xml, { xml: true });
  const root = $.root().children().get(0) as Element | undefined;
  const name = root?.tagName;
  if (name !== 'rss' && name !== 'feed') return finish('unsupported', [], null);
  const atom = name === 'feed';
  const head = (atom ? $(root!) : $(root!).children('channel')).children();
  const headText = (tag: string) => { const e = head.filter((_, x) => (x as Element).tagName === tag).first(); return e.length ? e.text() : undefined; };
  const items = head.filter((_, x) => (x as Element).tagName === (atom ? 'entry' : 'item')).get() as Element[];
  const rows = items.map((el, i) => {
    const fields = new Map<string, string>();
    $(el).children().each((_, c) => {
      const tag = (c as Element).tagName, key = tag.replace(/^g:/, '');
      const value = key === 'link' && atom && $(c).attr('href') ? $(c).attr('href')! : $(c).text();
      if (tag.startsWith('g:') || !fields.has(key)) fields.set(key, value);
    });
    return toRow(i, (n) => fields.get(n));
  });
  const ts = atom ? timestamp(headText('updated')) : timestamp(headText('lastBuildDate') ?? headText('pubDate'));
  return finish(atom ? 'atom' : 'rss', rows, ts, headText('language')?.trim());
}

function parseDelimited(text: string, contentType: string): ParsedFeed {
  const headLine = text.slice(0, text.search(/[\r\n]|$/));
  const tab = headLine.includes('\t') || /tab-separated/i.test(contentType);
  const records = splitRecords(text, tab ? '\t' : ',');
  const header = (records.shift() ?? []).map((h) => h.trim().toLowerCase().replace(/^g:/, '').replace(/\s+/g, '_'));
  if (!['id', 'title', 'link', 'price'].every((h) => header.includes(h))) return finish('unsupported', [], null);
  const rows = records.filter((r) => r.some((c) => c.trim())).map((r, i) => toRow(i, (n) => { const at = header.indexOf(n); return at < 0 ? undefined : r[at]; }));
  return finish(tab ? 'tsv' : 'csv', rows, null);
}

function splitRecords(text: string, sep: string): string[][] {
  const out: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}
