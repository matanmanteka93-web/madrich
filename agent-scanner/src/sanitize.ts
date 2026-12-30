/** Bounded, control-character-free text for storage. HTML escaping is left to React at render time. */
export function clip(value: string, max = 160): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const VARIANT_PARAM = /^(variant|variation_id|attribute_[\w-]+)$/;
const TRACKING_PARAM = /^(utm_\w+|gclid|fbclid|srsltid|_pos|_sid|_ss|ref|currency|country)$/i;

export function isVariantParam(name: string) { return VARIANT_PARAM.test(name); }

/** Evidence URL: scheme, host, path and variant selector only. */
export function safeUrl(input: string): string | undefined {
  try {
    const u = new URL(input);
    if (u.protocol !== 'https:') return undefined;
    const keep = [...u.searchParams].filter(([k, v]) => isVariantParam(k) && v.length <= 80).sort();
    return clip(`${u.origin}${u.pathname}${keep.length ? `?${new URLSearchParams(keep)}` : ''}`, 500);
  } catch { return undefined; }
}

/** Comparison key: no fragment, no tracking params, sorted query, no trailing slash. */
export function urlKey(input: string, opts: { selectors?: boolean } = {}): string | undefined {
  try {
    const u = new URL(input);
    const path = u.pathname.replace(/\/+$/, '') || '/';
    const q = [...u.searchParams]
      .filter(([k]) => !TRACKING_PARAM.test(k) && (opts.selectors !== false || !isVariantParam(k)))
      .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1));
    return `${u.origin}${path}${q.length ? `?${new URLSearchParams(q)}` : ''}`;
  } catch { return undefined; }
}
