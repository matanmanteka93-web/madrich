import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { FIXES, REASONS } from '@/report/copy';
import { RULES } from '@/score';

test('every reason code in the rule source has copy, and every rule has a fix and retest', () => {
  const src = readdirSync('src/rules').map((f) => readFileSync(`src/rules/${f}`, 'utf8')).join('\n') + readFileSync('src/extract/primary.ts', 'utf8');
  const codes = new Set([...src.matchAll(/(?:reason: |reason\) : |'(?:PASS|FAIL|UNKNOWN|N\/A)', |missing\(c, |\? |: )'([A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+)'/g)].map((m) => m[1]!));
  expect(codes.size).toBeGreaterThan(60);
  expect([...codes].filter((c) => !(c in REASONS))).toEqual([]);
  for (const r of RULES) { expect(FIXES[r.id]!.title).toBeTruthy(); expect(FIXES[r.id]!.how.generic).toBeTruthy(); expect(FIXES[r.id]!.retest).toBeTruthy(); }
});
