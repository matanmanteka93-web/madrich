import type { CheerioAPI } from 'cheerio';
import { isDecimal } from '../extract/money';
import type { PlatformProduct, PlatformSignals } from './types';

export function wooSignals($: CheerioAPI): PlatformSignals {
  return {
    asset: $('script[src], link[href]').toArray().some((e) => /\/plugins\/woocommerce\//.test($(e).attr('src') ?? $(e).attr('href') ?? '')),
    form: $('form.variations_form[data-product_id], form.cart [name="add-to-cart"]').length > 0 || $('body.single-product .product[id^="product-"]').length > 0,
  };
}

export function wooProduct($: CheerioAPI): PlatformProduct | undefined {
  const vf = $('form.variations_form').first();
  if (vf.length) {
    const optionNames = vf.find('select[name^="attribute_"]').toArray().map((e) => $(e).attr('name')!);
    let list: any;
    try { list = JSON.parse(vf.attr('data-product_variations') ?? 'null'); } catch { list = null; }
    const ok = Array.isArray(list) && list.length > 0 && list.every((v) => Number.isInteger(v?.variation_id));
    const parentId = vf.attr('data-product_id');
    return {
      platform: 'woocommerce', source: 'data-product_variations', parentId, complete: ok, variable: true, optionNames,
      variants: !ok ? [] : list.map((v: any) => {
        const attrs = Object.entries(v.attributes ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '');
        return {
          id: String(v.variation_id), sku: typeof v.sku === 'string' && v.sku.trim() ? v.sku.trim() : undefined,
          price: typeof v.display_price === 'number' && isDecimal(String(v.display_price)) ? String(v.display_price) : undefined,
          available: typeof v.is_in_stock === 'boolean' ? v.is_in_stock : undefined,
          options: Object.fromEntries(attrs), selector: Object.fromEntries(attrs),
        };
      }),
    };
  }
  const container = $('.product.product-type-simple, .product[class*="product-type-simple"]').first();
  const btn = $('form.cart [name="add-to-cart"]').first();
  const id = btn.attr('value') ?? ($('body.single-product').length ? $('.product[id^="product-"]').first().attr('id')?.slice(8) : undefined);
  if (!id || !/^\d+$/.test(id)) return undefined;
  const scope = btn.length ? btn.closest('.product').length ? btn.closest('.product') : $('body') : $('.product[id^="product-"]').first();
  const stock = scope.find('.stock').first();
  const simple = container.length > 0;
  return {
    platform: 'woocommerce', source: 'simple product form', parentId: id, complete: simple, variable: false, optionNames: [], defaultId: id,
    variants: [{ id, available: stock.hasClass('out-of-stock') ? false : stock.hasClass('in-stock') ? true : undefined, options: {}, selector: {} }],
  };
}

export type CheckoutLink =
  | { state: 'match' } | { state: 'other' } | { state: 'malformed' } | { state: 'unsupported' };

/**
 * Parses an advertised /checkout-link/ URL. Item syntax: id-or-sku:quantity:variation:cart-data, comma separated,
 * `~` escaping delimiters. Only a single item with quantity 1 and no extra data earns credit.
 */
export function matchCheckoutLink(href: string, item: { id?: string; sku?: string }): CheckoutLink {
  const url = new URL(href);
  const raw = url.searchParams.get('products');
  if (!raw?.trim()) return { state: 'malformed' };
  const split = (s: string, d: string) => { const out = ['']; for (let i = 0; i < s.length; i++) { if (s[i] === '~' && i + 1 < s.length) out[out.length - 1] += s[i]! + s[++i]!; else if (s[i] === d) out.push(''); else out[out.length - 1] += s[i]!; } return out; };
  const items = split(raw, ',').map((x) => split(x, ':'));
  if (items.some(([key, qty]) => !key || (qty !== undefined && qty !== '' && !/^[1-9]\d*$/.test(qty)))) return { state: 'malformed' };
  if (items.length !== 1) return { state: 'other' };
  const [key, qty, variation, data] = items[0]!;
  const name = key!.replace(/~(.)/g, '$1');
  const matches = /^\d+$/.test(name) ? name === item.id : name.startsWith('sku=') ? name.slice(4) === item.sku : name === item.sku;
  if (!matches || (qty && qty !== '1')) return { state: 'other' };
  if (variation || data || [...url.searchParams.keys()].some((k) => k !== 'products')) return { state: 'unsupported' };
  return { state: 'match' };
}
