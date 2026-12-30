import { expect, test } from 'vitest';
import { parseRobots } from '@/net/robots';

test('most specific group wins, longest match wins, allow wins ties', () => {
  const r = parseRobots(`
User-agent: *
Disallow: /

User-agent: agentreadinessscanner
User-agent: other
Disallow: /private
Allow: /private/ok
Disallow: /*.json$
Allow: /tie
Disallow: /tie
Sitemap: https://a.com/s1.xml
`, 'AgentReadinessScanner');
  expect(r.allows('/products/a')).toBe(true);
  expect(r.allows('/private/x')).toBe(false);
  expect(r.allows('/private/ok/1')).toBe(true);
  expect(r.allows('/products/a.json')).toBe(false);
  expect(r.allows('/products/a.json?x=1')).toBe(true);
  expect(r.allows('/tie')).toBe(true);
  expect(r.sitemaps).toEqual(['https://a.com/s1.xml']);
});

test('falls back to *, merges repeated groups, and an empty Disallow allows all', () => {
  const r = parseRobots('User-agent: *\nDisallow: /a # c\n\nUser-agent: x\nDisallow: /\n\nUser-agent: *\nDisallow: /b\nDisallow:\n', 'AgentReadinessScanner');
  expect([r.allows('/a'), r.allows('/b'), r.allows('/c')]).toEqual([false, false, true]);
  expect(parseRobots('', 'x').allows('/anything')).toBe(true);
});

test('percent-encoding is compared consistently and hostile patterns do not hang', () => {
  expect(parseRobots('User-agent: *\nDisallow: /caf%C3%A9', 'x').allows('/caf%c3%a9')).toBe(false);
  const r = parseRobots(`User-agent: *\nDisallow: /${'*a'.repeat(200)}$`, 'x');
  const t = Date.now();
  r.allows(`/${'a'.repeat(5000)}b`);
  expect(Date.now() - t).toBeLessThan(500);
});
