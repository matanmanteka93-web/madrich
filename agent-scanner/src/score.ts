import { LIMITS } from './config';
import type { Finding, Group, RuleUnit, Status } from './types';

export interface Rule { id: string; group: Group; weight: number; name: string; unit: RuleUnit }

export const RULES: readonly Rule[] = [
  { id: 'A1', group: 'A', weight: 10, name: 'Product identified in structured data', unit: 'page' },
  { id: 'A2', group: 'A', weight: 5, name: 'Product data present before JavaScript runs', unit: 'page' },
  { id: 'B1', group: 'B', weight: 8, name: 'Valid GTIN or ISBN', unit: 'product' },
  { id: 'B2', group: 'B', weight: 4, name: 'Brand and manufacturer part number', unit: 'product' },
  { id: 'C1', group: 'C', weight: 11, name: 'Readable price and currency', unit: 'offer' },
  { id: 'C2', group: 'C', weight: 9, name: 'Readable availability', unit: 'offer' },
  { id: 'D1', group: 'D', weight: 7, name: 'Variants linked and selectable', unit: 'product' },
  { id: 'D2', group: 'D', weight: 5, name: 'Size, color and material on each variant', unit: 'product' },
  { id: 'E1', group: 'E', weight: 8, name: 'Structured shipping terms', unit: 'offer' },
  { id: 'E2', group: 'E', weight: 8, name: 'Structured return policy', unit: 'offer' },
  { id: 'F1', group: 'F', weight: 6, name: 'Public product feed is readable', unit: 'store' },
  { id: 'F2', group: 'F', weight: 6, name: 'Feed is fresh and matches the store', unit: 'store' },
  { id: 'G1', group: 'G', weight: 5, name: 'Exact variant maps to a buy route', unit: 'product' },
  { id: 'G2', group: 'G', weight: 8, name: 'Checkout handoff link shape', unit: 'offer' },
];

export const GROUP_NAMES: Record<Group, string> = {
  A: 'Structured product data',
  B: 'Product identifiers',
  C: 'Price and availability',
  D: 'Variant identity and attributes',
  E: 'Shipping and returns',
  F: 'Product feed',
  G: 'Checkout handoff',
};

/** Exact non-negative rational, so thresholds and rounding never depend on float noise or input order. */
class Frac {
  constructor(readonly n: bigint, readonly d: bigint) {}
  static of(n: number, d = 1) { return new Frac(BigInt(n), BigInt(d)); }
  add(o: Frac) {
    const n = this.n * o.d + o.n * this.d, d = this.d * o.d, g = gcd(n, d);
    return new Frac(n / g, d / g);
  }
  isZero() { return this.n === 0n; }
  gt(o: Frac) { return this.n * o.d > o.n * this.d; }
  /** 100 × this / o, rounded half up. */
  pct(o: Frac) { const n = 200n * this.n * o.d + this.d * o.n, d = 2n * this.d * o.n; return Number(n / d); }
  /** this / o ≥ pct% */
  atLeastPct(o: Frac, pct: number) { return 100n * this.n * o.d >= BigInt(pct) * o.n * this.d; }
  num() { return Number(this.n) / Number(this.d); }
}
function gcd(a: bigint, b: bigint): bigint { while (b) [a, b] = [b, a % b]; return a || 1n; }
const ZERO = Frac.of(0);

export interface ScoreInput {
  findings: Finding[];
  pdpInspected: number;
  /** Known PDPs in the store, meaningful only when discovery was exhausted. */
  pdpKnown: number;
  discoveryExhausted: boolean;
  rules?: readonly Rule[];
}
export interface RuleResult {
  ruleId: string; group: Group; name: string; weight: number;
  counts: { pass: number; fail: number; unknown: number; na: number; applicable: number };
  failedWeight: number; unknownWeight: number; passedWeight: number;
}
export interface Totals { pass: number; fail: number; unknown: number; applicable: number }
export interface GroupResult extends Totals { group: Group; name: string; verified: number | null }
export interface ScoreResult {
  score: number | null;
  coverage: number | null;
  band: string | null;
  insufficientReason: 'NOTHING_APPLICABLE' | 'LOW_COVERAGE' | 'TOO_FEW_PAGES' | null;
  totals: Totals;
  rules: RuleResult[];
  groups: GroupResult[];
  fixes: RuleResult[];
  verificationGaps: RuleResult[];
}

// If a retry ever yields conflicting statuses for one unit, keep the most cautious claim.
const PRECEDENCE: Record<Status, number> = { FAIL: 3, UNKNOWN: 2, PASS: 1, 'N/A': 0 };

export function dedupeFindings(findings: Finding[]): Finding[] {
  const byKey = new Map<string, Finding>();
  for (const f of findings) {
    const k = `${f.ruleId}\u0000${f.unitKey}`;
    const prev = byKey.get(k);
    if (!prev || PRECEDENCE[f.status] > PRECEDENCE[prev.status]) byKey.set(k, f);
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, f]) => f);
}

export function band(score: number): string {
  return score < 50 ? 'Major gaps' : score < 80 ? 'Needs work' : 'Strong on tested signals';
}

export function scoreFindings(input: ScoreInput): ScoreResult {
  const rules = input.rules ?? RULES;
  const findings = dedupeFindings(input.findings);
  let P = ZERO, F = ZERO, U = ZERO;
  const perGroup = new Map<Group, { P: Frac; F: Frac; U: Frac }>();
  const results: (RuleResult & { exactFail: Frac; exactUnknown: Frac })[] = [];

  for (const rule of rules) {
    const own = findings.filter((f) => f.ruleId === rule.id);
    const count = (s: Status) => own.filter((f) => f.status === s).length;
    const pass = count('PASS'), fail = count('FAIL'), unknown = count('UNKNOWN'), na = count('N/A');
    const n = pass + fail + unknown;
    const part = (c: number) => (n ? Frac.of(rule.weight * c, n) : ZERO);
    const p = part(pass), f = part(fail), u = part(unknown);
    P = P.add(p); F = F.add(f); U = U.add(u);
    const g = perGroup.get(rule.group) ?? { P: ZERO, F: ZERO, U: ZERO };
    perGroup.set(rule.group, { P: g.P.add(p), F: g.F.add(f), U: g.U.add(u) });
    results.push({
      ruleId: rule.id, group: rule.group, name: rule.name, weight: rule.weight,
      counts: { pass, fail, unknown, na, applicable: n },
      passedWeight: p.num(), failedWeight: f.num(), unknownWeight: u.num(), exactFail: f, exactUnknown: u,
    });
  }

  const known = P.add(F), A = known.add(U);
  const enoughPages =
    input.pdpInspected >= LIMITS.minPdps ||
    (input.discoveryExhausted && input.pdpInspected > 0 && input.pdpInspected >= input.pdpKnown);
  const insufficientReason = A.isZero()
    ? 'NOTHING_APPLICABLE'
    : !known.atLeastPct(A, LIMITS.minCoverage) ? 'LOW_COVERAGE'
    : !enoughPages ? 'TOO_FEW_PAGES' : null;
  const score = insufficientReason ? null : P.pct(known);
  const strip = ({ exactFail: _f, exactUnknown: _u, ...r }: (typeof results)[number]): RuleResult => r;
  const ranked = (key: 'exactFail' | 'exactUnknown') =>
    results
      .filter((r) => !r[key].isZero())
      .sort((a, b) => (a[key].gt(b[key]) ? -1 : b[key].gt(a[key]) ? 1 : a.ruleId < b.ruleId ? -1 : 1))
      .map(strip);

  return {
    score,
    coverage: A.isZero() ? null : known.pct(A),
    band: score === null ? null : band(score),
    insufficientReason,
    totals: { pass: P.num(), fail: F.num(), unknown: U.num(), applicable: A.num() },
    rules: results.map(strip),
    groups: [...perGroup.entries()].map(([group, g]) => {
      const kn = g.P.add(g.F);
      return {
        group, name: GROUP_NAMES[group], pass: g.P.num(), fail: g.F.num(), unknown: g.U.num(),
        applicable: kn.add(g.U).num(), verified: kn.isZero() ? null : g.P.pct(kn),
      };
    }),
    fixes: ranked('exactFail').slice(0, 3),
    verificationGaps: ranked('exactUnknown'),
  };
}
