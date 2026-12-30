import { LIMITS, RULES_VERSION, SCORE_VERSION } from '../config';
import type { ScanInput, ScanOutput } from '../scan';
import { GROUP_NAMES, RULES } from '../score';
import type { Finding, Group, Platform, Status } from '../types';
import { CAPS, FIXES, howFor, INSUFFICIENT, REASONS, stopText } from './copy';

export type CheckLabel = 'PASSED' | 'NEEDS FIX' | 'NOT VERIFIED' | 'NOT APPLICABLE';
export interface EvidenceItem { status: CheckLabel; reasonCode: string; message: string; unit: string; url?: string; observed: Record<string, string | number | boolean | null>; stage?: string; parserPath: string; checkedAt: string; warnings: string[] }
export interface CheckReport {
  ruleId: string; name: string; weight: number; status: CheckLabel;
  counts: { pass: number; fail: number; unknown: number; na: number; applicable: number };
  pointImpact: number; unverifiedPoints: number;
  evidence: EvidenceItem[]; omittedEvidence: number;
  fix: { title: string; how: string; example: string; retest: string } | null;
}
export interface CategoryReport { group: Group; name: string; pass: number; fail: number; unknown: number; applicable: number; verified: number | null; checks: CheckReport[] }
export interface Report {
  domain: string; platform: { name: Platform; detection: string }; scannedAt: string;
  rulesVersion: string; scoreVersion: number; market: string; destinationCountry: string | null; status: ScanOutput['status'];
  counts: { pdpAttempted: number; pdpInspected: number; offersSampled: number; offersKnown: number; policyPages: number; discoveryExhausted: boolean };
  capsHit: { code: string; text: string }[];
  score: number | null; band: string | null; evidenceCoverage: number | null; insufficientReason: string | null;
  totals: { pass: number; fail: number; unknown: number; applicable: number }; weights: Record<string, number>;
  summary: string[];
  categories: CategoryReport[];
  fixes: { ruleId: string; title: string; affected: number; applicable: number; points: number; url?: string; message: string; example: string; how: string; retest: string }[];
  gaps: { ruleId: string; name: string; unverified: number; applicable: number; points: number; message: string }[];
  limitations: string[];
}

const LABEL: Record<Status, CheckLabel> = { PASS: 'PASSED', FAIL: 'NEEDS FIX', UNKNOWN: 'NOT VERIFIED', 'N/A': 'NOT APPLICABLE' };
const ORDER: Record<Status, number> = { FAIL: 0, UNKNOWN: 1, PASS: 2, 'N/A': 3 };
const MAX_EVIDENCE = 6;

function commonest(fs: Finding[]): Finding | undefined {
  const by = new Map<string, Finding[]>();
  for (const f of fs) by.set(f.reasonCode, [...(by.get(f.reasonCode) ?? []), f]);
  return [...by.entries()].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))[0]?.[1][0];
}

export function buildReport(out: ScanOutput, input: ScanInput): Report {
  const s = out.score, platform = out.platform.name;
  const of = (id: string) => out.findings.filter((f) => f.ruleId === id).sort((a, b) => ORDER[a.status] - ORDER[b.status] || (a.unitKey < b.unitKey ? -1 : 1));
  const text = (f: Finding | undefined) => (f ? REASONS[f.reasonCode] ?? '' : '');

  const categories: CategoryReport[] = s.groups.map((g) => ({
    group: g.group, name: GROUP_NAMES[g.group], pass: g.pass, fail: g.fail, unknown: g.unknown, applicable: g.applicable, verified: g.verified,
    checks: s.rules.filter((r) => r.group === g.group).map((r) => {
      const fs = of(r.ruleId), { pass, fail, unknown } = r.counts;
      return {
        ruleId: r.ruleId, name: r.name, weight: r.weight, counts: r.counts,
        status: fail ? 'NEEDS FIX' : unknown ? 'NOT VERIFIED' : pass ? 'PASSED' : 'NOT APPLICABLE',
        pointImpact: r.failedWeight, unverifiedPoints: r.unknownWeight,
        evidence: fs.slice(0, MAX_EVIDENCE).map((f) => ({ status: LABEL[f.status], reasonCode: f.reasonCode, message: text(f), unit: f.unitKey, url: f.evidence.url, observed: f.evidence.observed, stage: f.evidence.stage, parserPath: f.parserPath, checkedAt: f.checkedAt, warnings: f.evidence.warnings ?? [] })),
        omittedEvidence: Math.max(0, fs.length - MAX_EVIDENCE),
        fix: fail ? { title: FIXES[r.ruleId]!.title, how: howFor(r.ruleId, platform), example: FIXES[r.ruleId]!.example, retest: FIXES[r.ruleId]!.retest } : null,
      };
    }),
  }));

  const fixes = s.fixes.map((r) => {
    const f = commonest(of(r.ruleId).filter((x) => x.status === 'FAIL'));
    return { ruleId: r.ruleId, title: FIXES[r.ruleId]!.title, affected: r.counts.fail, applicable: r.counts.applicable, points: r.failedWeight, url: f?.evidence.url, message: text(f), example: FIXES[r.ruleId]!.example, how: howFor(r.ruleId, platform), retest: FIXES[r.ruleId]!.retest };
  });
  const gaps = s.verificationGaps.map((r) => ({ ruleId: r.ruleId, name: r.name, unverified: r.counts.unknown, applicable: r.counts.applicable, points: r.unknownWeight, message: text(commonest(of(r.ruleId).filter((x) => x.status === 'UNKNOWN'))) }));

  const { sample } = out;
  const insufficientReason = s.score !== null ? null : out.stopReason ? stopText(out.stopReason) : INSUFFICIENT[s.insufficientReason ?? 'LOW_COVERAGE']!;
  const summary: string[] = [];
  const passed = s.rules.filter((r) => r.counts.pass > 0 && !r.counts.fail && !r.counts.unknown).map((r) => r.name.toLowerCase());
  if (passed.length) summary.push(`Passing on every sampled item: ${passed.slice(0, 3).join('; ')}.`);
  if (fixes[0]) summary.push(`Biggest gap: ${fixes[0].message.replace(/\.$/, '')} (${fixes[0].affected} of ${fixes[0].applicable}).`);
  if (s.rules.some((r) => r.ruleId === 'F1' && r.counts.unknown)) summary.push('Your product feed could not be verified from public evidence.');
  summary.push('Checkout was not run.');

  const limitations = [
    ...(out.stopReason && s.score !== null ? [stopText(out.stopReason)] : []),
    ...(sample.discoveryExhausted ? [] : [`This is a sample of up to ${LIMITS.targetPdps} product pages, not the whole catalogue.`]),
    input.destinationCountry ? `Shipping and returns were checked for ${input.destinationCountry} only.` : 'No destination country was selected, so shipping and returns show which countries your markup covers, not whether you ship to a given buyer.',
    'One anonymous visit, one language and one moment in time. Prices and stock are observations, not guarantees.',
    'The score follows this tool’s own rubric. It is not a search ranking factor, an endorsement, or a forecast of traffic or sales.',
    'Checkout was not run and no cart was created.',
  ];

  return {
    domain: new URL(out.origin).hostname, platform: out.platform, scannedAt: out.scannedAt, rulesVersion: RULES_VERSION, scoreVersion: SCORE_VERSION,
    market: out.market ?? 'unknown', destinationCountry: input.destinationCountry ?? null, status: out.status,
    counts: { pdpAttempted: sample.pdpAttempted, pdpInspected: sample.pdpInspected, offersSampled: sample.offersSampled, offersKnown: sample.offersKnown, policyPages: sample.policyPages, discoveryExhausted: sample.discoveryExhausted },
    capsHit: out.caps.map((code) => ({ code, text: CAPS[code] ?? code })),
    score: s.score, band: s.band, evidenceCoverage: s.coverage, insufficientReason, totals: s.totals,
    weights: Object.fromEntries(RULES.map((r) => [r.id, r.weight])),
    summary,
    categories, fixes, gaps, limitations,
  };
}
