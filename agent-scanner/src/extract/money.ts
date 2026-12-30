/** Decimal strings only: no floats, no currency conversion. */
export interface Money { amount: string; currency: string }

const ISO4217 = new Set(('AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VED VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG').split(' '));
export const isCurrency = (c: string | undefined): c is string => !!c && ISO4217.has(c);

export const isDecimal = (v: string) => /^\d{1,15}(\.\d{1,6})?$/.test(v.trim());

export function sameAmount(a: string, b: string): boolean {
  const norm = (v: string) => { const [i = '0', f = ''] = v.trim().split('.'); return `${i.replace(/^0+(?=\d)/, '')}.${f.replace(/0+$/, '')}`; };
  return norm(a) === norm(b);
}
/** Shopify theme data stores prices as integer hundredths regardless of currency. */
export const fromHundredths = (n: number) => { const s = String(n).padStart(3, '0'); return `${s.slice(0, -2)}.${s.slice(-2)}`; };

/** Google feed style: "12.50 USD" (or "USD 12.50"). */
export function parseFeedPrice(raw: string | undefined): Money | undefined {
  const m = raw?.trim().match(/^(\d+(?:\.\d+)?)\s*([A-Z]{3})$|^([A-Z]{3})\s*(\d+(?:\.\d+)?)$/);
  if (!m) return undefined;
  const amount = m[1] ?? m[4]!, currency = m[2] ?? m[3]!;
  return isDecimal(amount) && isCurrency(currency) ? { amount, currency } : undefined;
}
