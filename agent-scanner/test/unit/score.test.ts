import { describe, expect, test } from 'vitest';
import { scoreFindings, RULES, type ScoreInput } from '@/score';
import type { Finding, Status } from '@/types';

const f = (ruleId: string, unitKey: string, status: Status): Finding => ({
  ruleId, unitKey, status, reasonCode: 'TEST', evidence: { observed: {} }, checkedAt: '2026-01-01T00:00:00.000Z', parserPath: 'test',
});
const base = { pdpInspected: 10, pdpKnown: 10, discoveryExhausted: false } satisfies Partial<ScoreInput>;
const all = (status: Status) => RULES.map((r) => f(r.id, 'u1', status));

describe('rubric weights', () => {
  test('sum to 100 and match the spec per group', () => {
    const byGroup: Record<string, number> = {};
    for (const r of RULES) byGroup[r.group] = (byGroup[r.group] ?? 0) + r.weight;
    expect(byGroup).toEqual({ A: 15, B: 12, C: 20, D: 12, E: 16, F: 12, G: 13 });
  });
});

describe('scoreFindings', () => {
  const rules = [{ id: 'X1', group: 'A' as const, weight: 100, name: 'x', unit: 'offer' as const }];

  test('P=70 F=18 U=12 gives 80 and 88% coverage', () => {
    const findings = [
      ...Array.from({ length: 70 }, (_, i) => f('X1', `p${i}`, 'PASS')),
      ...Array.from({ length: 18 }, (_, i) => f('X1', `f${i}`, 'FAIL')),
      ...Array.from({ length: 12 }, (_, i) => f('X1', `u${i}`, 'UNKNOWN')),
    ];
    const s = scoreFindings({ findings, rules, ...base });
    expect(s.score).toBe(80);
    expect(s.coverage).toBe(88);
    expect(s.band).toBe('Strong on tested signals');
    expect([s.totals.pass, s.totals.fail, s.totals.unknown]).toEqual([70, 18, 12]);
  });

  test('all positives 100, all negatives 0, all unknown no score', () => {
    expect(scoreFindings({ findings: all('PASS'), ...base }).score).toBe(100);
    expect(scoreFindings({ findings: all('FAIL'), ...base }).score).toBe(0);
    const u = scoreFindings({ findings: all('UNKNOWN'), ...base });
    expect(u.score).toBeNull();
    expect(u.insufficientReason).toBe('LOW_COVERAGE');
  });

  test('a fully N/A group leaves the denominator', () => {
    const findings = RULES.map((r) => f(r.id, 'u1', r.group === 'D' ? 'N/A' : 'PASS'));
    const s = scoreFindings({ findings, ...base });
    expect(s.totals.applicable).toBe(88);
    expect(s.score).toBe(100);
    expect(s.groups.find((g) => g.group === 'D')!.verified).toBeNull();
  });

  test('69.9% raw coverage yields no score although it displays as 70%', () => {
    const findings = [
      ...Array.from({ length: 699 }, (_, i) => f('X1', `p${i}`, 'PASS')),
      ...Array.from({ length: 301 }, (_, i) => f('X1', `u${i}`, 'UNKNOWN')),
    ];
    const s = scoreFindings({ findings, rules, ...base });
    expect(s.coverage).toBe(70);
    expect(s.score).toBeNull();
    const edge = scoreFindings({ findings: [...findings.slice(0, 699), f('X1', 'p699', 'PASS'), ...findings.slice(700)], rules, ...base });
    expect(edge.score).toBe(100);
  });

  test('duplicates and order do not change the result', () => {
    const findings = RULES.flatMap((r, i) => [f(r.id, 'a', i % 3 ? 'PASS' : 'FAIL'), f(r.id, 'b', i % 4 ? 'PASS' : 'UNKNOWN'), f(r.id, 'c', 'PASS')]);
    const one = scoreFindings({ findings, ...base });
    const two = scoreFindings({ findings: [...findings, ...findings].reverse(), ...base });
    expect(two).toEqual(one);
  });

  test('rounds half up exactly', () => {
    const findings = [
      ...Array.from({ length: 201 }, (_, i) => f('X1', `p${i}`, 'PASS')),
      ...Array.from({ length: 199 }, (_, i) => f('X1', `f${i}`, 'FAIL')),
    ]; // 50.25
    expect(scoreFindings({ findings, rules, ...base }).score).toBe(50);
    const half = [...Array.from({ length: 101 }, (_, i) => f('X1', `p${i}`, 'PASS')), ...Array.from({ length: 99 }, (_, i) => f('X1', `f${i}`, 'FAIL'))]; // 50.5
    expect(scoreFindings({ findings: half, rules, ...base }).score).toBe(51);
  });

  test('needs 3 inspected PDPs unless every known PDP was inspected and discovery was exhausted', () => {
    const findings = all('PASS');
    expect(scoreFindings({ findings, pdpInspected: 2, pdpKnown: 2, discoveryExhausted: false }).insufficientReason).toBe('TOO_FEW_PAGES');
    expect(scoreFindings({ findings, pdpInspected: 2, pdpKnown: 2, discoveryExhausted: true }).score).toBe(100);
    expect(scoreFindings({ findings, pdpInspected: 1, pdpKnown: 2, discoveryExhausted: true }).score).toBeNull();
    expect(scoreFindings({ findings, pdpInspected: 0, pdpKnown: 0, discoveryExhausted: true }).score).toBeNull();
  });

  test('priority fixes sort by unrounded failed weight, then check id', () => {
    const findings = [f('E2', 'a', 'FAIL'), f('E1', 'a', 'FAIL'), f('C1', 'a', 'FAIL'), f('C1', 'b', 'PASS'), f('A1', 'a', 'UNKNOWN')];
    const s = scoreFindings({ findings, ...base });
    expect(s.fixes.map((x) => x.ruleId)).toEqual(['E1', 'E2', 'C1']);
    expect(s.fixes[2]!.failedWeight).toBeCloseTo(5.5);
    expect(s.verificationGaps.map((x) => x.ruleId)).toEqual(['A1']);
  });
});
