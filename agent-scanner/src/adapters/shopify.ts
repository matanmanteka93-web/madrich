import type { CheerioAPI } from 'cheerio';
import { fromHundredths, isDecimal } from '../extract/money';
import type { PlatformProduct, PlatformSignals, PlatformVariant } from './types';

/** Reads `marker {json}` from inline script text without evaluating it. */
export function jsonAfter(text: string, marker: RegExp): unknown {
  const m = marker.exec(text);
  if (!m) return undefined;
  const start = text.indexOf('{', m.index + m[0].length - 1);
  if (start < 0 || text.slice(m.index + m[0].length, start).trim()) return undefined;
  let depth = 0, str = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return undefined; } }
  }
  return undefined;
}

export function shopifySignals($: CheerioAPI): PlatformSignals {
  return {
    asset: $('script[src], link[href]').toArray().some((e) => /\/\/cdn\.shopify\.com\/|\/cdn\/shop\//.test($(e).attr('src') ?? $(e).attr('href') ?? '')),
    form: $('form[action*="/cart/add"]').toArray().some((f) => $(f).find('[name="id"]').length > 0),
  };
}

export function shopifyMarket(scripts: string): { country?: string; currency?: string } {
  const country = scripts.match(/Shopify\.country\s*=\s*"([A-Z]{2})"/)?.[1];
  const cur = jsonAfter(scripts, /Shopify\.currency\s*=\s*\{/) as { active?: unknown } | undefined;
  return { country, currency: typeof cur?.active === 'string' ? cur.active : undefined };
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : typeof v === 'string' && /^\d+$/.test(v) ? v : undefined);
const price = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? fromHundredths(v) : typeof v === 'string' && v.includes('.') && isDecimal(v) ? v : undefined);

export function shopifyProduct($: CheerioAPI, pageUrl: string, scripts: string): PlatformProduct | undefined {
  const handle = new URL(pageUrl).pathname.match(/\/products\/([^/]+)/)?.[1];
  const form = $('form[action*="/cart/add"]').filter((_, f) => $(f).find('[name="id"]').length > 0).first();
  const field = form.find('[name="id"]').first();
  const formIds = field.is('select') ? field.find('option').toArray().map((o) => $(o).attr('value') ?? '').filter((v) => /^\d+$/.test(v)) : [field.attr('value') ?? ''].filter((v) => /^\d+$/.test(v));
  const selected = new URL(pageUrl).searchParams.get('variant') ?? (field.is('select') ? field.find('option[selected]').attr('value') : field.attr('value'));

  const found: { source: string; p: Record<string, any> }[] = [];
  // Stock themes print the variant list as a bare array. It carries stock status but no product identity,
  // so it only adds detail to variants already known from elsewhere on the page.
  const detail = new Map<string, Record<string, any>>();
  $('script[type="application/json"]').each((i, s) => {
    let j: unknown;
    try { j = JSON.parse($(s).text()); } catch { return; }
    if (Array.isArray(j)) for (const v of j) if (isObj(v) && id(v.id)) detail.set(id(v.id)!, v);
    for (const c of [j, isObj(j) ? j.product : undefined]) if (isObj(c) && Array.isArray(c.variants) && c.variants.length && c.variants.every((v) => isObj(v) && id(v.id))) found.push({ source: `application/json#${i}`, p: c });
  });
  const meta = jsonAfter(scripts, /\bvar meta\s*=\s*\{/);
  const metaProduct = isObj(meta) && isObj(meta.product) && Array.isArray(meta.product.variants) ? meta.product : undefined;
  const metaIds = new Set((metaProduct?.variants ?? []).map((v: any) => id(v?.id)));
  // Recommendation widgets embed other products, so bind by page identity before trusting a blob.
  const main = found.find((f) => metaProduct && f.p.variants.some((v: any) => metaIds.has(id(v.id))))
    ?? found.find((f) => handle && f.p.handle === handle)
    ?? found.find((f) => formIds.length > 0 && f.p.variants.some((v: any) => formIds.includes(id(v.id)!)))
    ?? (metaProduct?.variants.length && metaProduct.variants.every((v: any) => isObj(v) && id(v.id)) ? { source: 'inline meta.product', p: metaProduct } : undefined);

  const formOptions = form.find('[name^="options["]').toArray().map((e) => $(e).attr('name')!.match(/^options\[(.+)\]$/)?.[1]).filter((v): v is string => !!v);
  if (!main) {
    if (!formIds.length) return undefined;
    const list = field.is('select');
    return {
      platform: 'shopify', source: 'product form', complete: list, variable: formIds.length > 1, optionNames: [...new Set(formOptions)], defaultId: selected,
      variants: formIds.map((v) => ({ id: v, options: {}, selector: { variant: v } })),
    };
  }
  const p = main.p;
  const names: string[] = Array.isArray(p.options) ? p.options.map((o: any) => (typeof o === 'string' ? o : isObj(o) && typeof o.name === 'string' ? o.name : '')).filter(Boolean) : [...new Set(formOptions)];
  const variants: PlatformVariant[] = p.variants.map((known: any) => {
    const v = { ...known, ...detail.get(id(known.id)!) };
    const vals = Array.isArray(v.options) ? v.options : [v.option1, v.option2, v.option3];
    return {
      id: id(v.id)!, sku: typeof v.sku === 'string' && v.sku.trim() ? v.sku.trim() : undefined, price: price(v.price),
      available: typeof v.available === 'boolean' ? v.available : undefined,
      options: Object.fromEntries(names.flatMap((n, i) => (typeof vals[i] === 'string' && vals[i] ? [[n, vals[i]]] : []))),
      selector: { variant: id(v.id)! },
    };
  });
  const single = variants.length === 1;
  return {
    platform: 'shopify', source: main.source, parentId: id(p.id), variants, complete: true, variable: !single,
    optionNames: single ? [] : names, defaultId: variants.some((v) => v.id === selected) ? selected : undefined,
  };
}
