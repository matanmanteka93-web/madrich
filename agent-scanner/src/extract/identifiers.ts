const PLACEHOLDERS = new Set(['', 'n/a', 'na', 'none', 'null', 'undefined', 'unknown', 'tbd', '-', 'does not apply', 'not applicable', 'default']);
export const isPlaceholder = (v: string) => PLACEHOLDERS.has(v.trim().toLowerCase());

export const GTIN_FIELDS = ['gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14', 'isbn'] as const;
export type GtinField = (typeof GTIN_FIELDS)[number];
const LENGTHS: Record<GtinField, number[]> = { gtin: [8, 12, 13, 14], gtin8: [8], gtin12: [12], gtin13: [13], gtin14: [14], isbn: [13] };

export type GtinCheck =
  | { ok: true; value: string }
  | { ok: false; reason: 'PLACEHOLDER' | 'NOT_NUMERIC' | 'BAD_LENGTH' | 'ALL_ZERO' | 'NOT_ISBN13' | 'BAD_CHECK_DIGIT' };

/** Syntax only: a valid check digit does not prove the number was issued. */
export function checkGtin(field: GtinField, raw: string): GtinCheck {
  if (isPlaceholder(raw)) return { ok: false, reason: 'PLACEHOLDER' };
  const v = raw.trim().replace(/[\s-]/g, '');
  if (field === 'isbn' && /^\d{9}[\dXx]$/.test(v)) return { ok: false, reason: 'BAD_LENGTH' };
  if (!/^\d+$/.test(v)) return { ok: false, reason: 'NOT_NUMERIC' };
  if (!LENGTHS[field].includes(v.length)) return { ok: false, reason: 'BAD_LENGTH' };
  if (/^0+$/.test(v)) return { ok: false, reason: 'ALL_ZERO' };
  if (field === 'isbn' && !/^97[89]/.test(v)) return { ok: false, reason: 'NOT_ISBN13' };
  let sum = 0;
  for (let i = v.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(v[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(v.at(-1)) ? { ok: true, value: v } : { ok: false, reason: 'BAD_CHECK_DIGIT' };
}
