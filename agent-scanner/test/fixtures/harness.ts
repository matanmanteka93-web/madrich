import type { Transport, TransportResponse } from '@/net/transport';
import type { Clock } from '@/net/session';

export type Reply = string | { status?: number; headers?: Record<string, string>; body?: string; truncated?: boolean; error?: string; delayMs?: number };

/** Virtual time: sleeping advances the clock instantly. */
export class FakeClock implements Clock {
  constructor(public t = Date.parse('2026-07-01T12:00:00Z')) {}
  now() { return this.t; }
  async sleep(ms: number) { this.t += Math.max(0, ms); }
}

/** Serves fixture pages by exact URL and logs every request that would have left the machine. */
export class FixtureTransport implements Transport {
  log: { method: string; url: string; at: number }[] = [];
  constructor(readonly routes: Record<string, Reply | ((n: number) => Reply)>, readonly clock: FakeClock) {}
  async request(url: URL, opts: { maxBytes: number }): Promise<TransportResponse> {
    this.log.push({ method: 'GET', url: url.href, at: this.clock.now() });
    const route = this.routes[url.href];
    const n = this.log.filter((l) => l.url === url.href).length;
    const r = typeof route === 'function' ? route(n) : route;
    if (r === undefined) return { status: 404, headers: { 'content-type': 'text/html' }, body: Buffer.from('not found'), truncated: false };
    const reply = typeof r === 'string' ? { body: r } : r;
    if (reply.delayMs) this.clock.t += reply.delayMs;
    if (reply.error) throw new Error(reply.error);
    const body = Buffer.from(reply.body ?? '');
    const type = url.pathname.endsWith('.xml') ? 'application/xml' : url.pathname.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8';
    return { status: reply.status ?? 200, headers: { 'content-type': type, ...reply.headers }, body: body.subarray(0, opts.maxBytes), truncated: reply.truncated ?? body.length > opts.maxBytes };
  }
}

import type { Renderer } from '@/render/types';
import { runScan, type ScanInput, type ScanOutput } from '@/scan';

/** Stands in for Chromium: returns a fixed DOM for known pages. */
export class FakeRenderer implements Renderer {
  calls: string[] = [];
  constructor(readonly pages: Record<string, string> = {}, readonly incomplete: string[] = []) {}
  async render(req: { url: string; html: string }) {
    this.calls.push(req.url);
    return { ok: true as const, html: this.pages[req.url] ?? req.html, incomplete: this.incomplete, ms: 100 };
  }
  async close() {}
}

export async function scan(routes: Record<string, Reply | ((n: number) => Reply)>, input: Partial<ScanInput> & { storeUrl: string }, rendered: Record<string, string> = {}, renderer = new FakeRenderer(rendered)) {
  const clock = new FakeClock(), transport = new FixtureTransport(routes, clock);
  const out = await runScan(input, { transport, clock, renderer });
  return { out, transport, renderer, clock, ...view(out) };
}
export function view(out: ScanOutput) {
  const find = (rule: string, unit?: string) => {
    const hits = out.findings.filter((f) => f.ruleId === rule && (!unit || f.unitKey.includes(unit)));
    if (hits.length !== 1) throw new Error(`${rule}/${unit}: ${hits.length} findings: ${out.findings.filter((f) => f.ruleId === rule).map((f) => f.unitKey).join(', ')}`);
    return hits[0]!;
  };
  return { find, brief: (rule: string, unit?: string) => { const f = find(rule, unit); return `${f.status} ${f.reasonCode}`; } };
}
export const transactional = (t: FixtureTransport) => t.log.filter((l) => /\/(cart|checkout|checkout-link|buy|account|orders)\b/.test(new URL(l.url).pathname));
