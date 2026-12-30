import { LIMITS, ROBOTS_TOKEN } from '../config';
import { checkUrl, isForbiddenPath, sameSite } from './policy';
import { parseRobots, type Robots } from './robots';
import type { Transport, TransportResponse } from './transport';

export interface Clock { now(): number; sleep(ms: number): Promise<void> }
export const systemClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))) };

export type StopReason = 'BLOCKED' | 'THROTTLED' | 'CHALLENGE' | 'PASSWORD_PROTECTED' | 'ROBOTS_UNREACHABLE';
export type FetchResult =
  | { ok: true; url: string; status: number; contentType: string; body: string }
  | { ok: false; reason: string; status?: number };

export interface SessionOptions { transport: Transport; clock?: Clock; origin?: string; startedAt?: number }
type Scope = 'store' | 'settle' | 'feed';
interface GetOptions { maxBytes?: number; scope?: Scope; accept?: string; deadline?: number }

/**
 * Everything a scan reads goes through here: scope, robots, pacing, budgets and stop conditions.
 * Requests are serialised, so the per-origin interval also bounds concurrency.
 */
export class FetchSession {
  readonly stats = { fetches: 0, errors: 0, retryAfterMs: 0 };
  readonly caps = new Set<string>();
  readonly startedAt: number;
  origin: string | undefined;
  private readonly clock: Clock;
  private readonly transport: Transport;
  private readonly robots = new Map<string, Robots>();
  private readonly stops = new Map<string, StopReason>();
  private readonly lastAt = new Map<string, number>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(o: SessionOptions) {
    this.transport = o.transport; this.clock = o.clock ?? systemClock; this.origin = o.origin;
    this.startedAt = o.startedAt ?? this.clock.now();
  }

  stopped(origin = this.origin): StopReason | undefined { return origin ? this.stops.get(origin) : undefined; }
  stop(origin: string, reason: StopReason) { if (!this.stops.has(origin)) this.stops.set(origin, reason); }
  now() { return this.clock.now(); }
  remainingMs() { return this.startedAt + LIMITS.wallMs - LIMITS.finishReserveMs - this.clock.now(); }
  remainingFetches() { return LIMITS.maxFetches - this.stats.fetches; }
  sitemaps() { return this.origin ? this.robots.get(this.origin)?.sitemaps ?? [] : []; }
  allowedByRobots(url: URL) { return this.robots.get(url.origin)?.allows(url.pathname + url.search) ?? true; }

  get(url: string, opts: GetOptions = {}): Promise<FetchResult> {
    const run = this.chain.then(() => this.follow(url, opts));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async follow(input: string, opts: GetOptions): Promise<FetchResult> {
    const scope = opts.scope ?? 'store';
    let target = input, retried = false;
    for (let hop = 0; hop <= LIMITS.maxRedirects;) {
      const check = checkUrl(target);
      if (!check.ok) return { ok: false, reason: check.reason };
      const url = check.url;
      if (scope === 'store' && url.origin !== this.origin) return { ok: false, reason: 'OUT_OF_SCOPE' };
      if (scope === 'settle' && !sameSite(url, new URL(input))) return { ok: false, reason: 'OUT_OF_SCOPE' };
      if (isForbiddenPath(url)) return { ok: false, reason: 'FORBIDDEN_ROUTE' };
      const robots = await this.ensureRobots(url.origin);
      if (robots) return { ok: false, reason: robots };
      if (!this.allowedByRobots(url)) return { ok: false, reason: 'ROBOTS_DISALLOWED' };

      const res = await this.send(url, opts);
      if ('reason' in res) return { ok: false, reason: res.reason };
      const { status, headers } = res;
      if (status >= 300 && status < 400 && headers.location) {
        hop++;
        try { target = new URL(headers.location, url).href; } catch { return { ok: false, reason: 'BAD_REDIRECT', status }; }
        continue;
      }
      if (status === 429) {
        this.stats.retryAfterMs = Math.max(this.stats.retryAfterMs, this.retryAfter(headers['retry-after']) ?? 0);
        this.stop(url.origin, 'THROTTLED');
        return { ok: false, reason: 'THROTTLED', status };
      }
      const body = decode(res);
      if (isChallenge(status, headers, body)) { this.stop(url.origin, 'CHALLENGE'); return { ok: false, reason: 'CHALLENGE', status }; }
      if (status === 401 || status === 403) { this.stop(url.origin, 'BLOCKED'); return { ok: false, reason: 'BLOCKED', status }; }
      if (status >= 500) {
        const wait = this.retryAfter(headers['retry-after']) ?? LIMITS.minIntervalMs;
        if (!retried && wait <= LIMITS.maxRetryAfterMs) { retried = true; await this.clock.sleep(wait); continue; }
        this.stats.retryAfterMs = Math.max(this.stats.retryAfterMs, wait > LIMITS.maxRetryAfterMs ? wait : 0);
        this.stats.errors++;
        return { ok: false, reason: 'SERVER_ERROR', status };
      }
      if (status === 404 || status === 410) return { ok: false, reason: 'NOT_FOUND', status };
      if (status < 200 || status >= 300) return { ok: false, reason: 'HTTP_ERROR', status };
      if (res.truncated) { this.caps.add('SIZE_CAP'); return { ok: false, reason: 'SIZE_CAP', status }; }
      if (/^\/password\/?$/.test(url.pathname) && scope !== 'feed') { this.stop(url.origin, 'PASSWORD_PROTECTED'); return { ok: false, reason: 'PASSWORD_PROTECTED', status }; }
      return { ok: true, url: url.href, status, contentType: headers['content-type'] ?? '', body };
    }
    return { ok: false, reason: 'TOO_MANY_REDIRECTS' };
  }

  /** Returns a reason when the origin must not be crawled. */
  private async ensureRobots(origin: string): Promise<string | undefined> {
    if (this.stops.has(origin)) return 'ORIGIN_STOPPED';
    if (this.robots.has(origin)) return undefined;
    let url = new URL('/robots.txt', origin);
    for (let hop = 0; hop <= LIMITS.maxRedirects; hop++) {
      const res = await this.send(url, { maxBytes: 512 * 1024 });
      if ('reason' in res) {
        if (res.reason === 'FETCH_BUDGET' || res.reason === 'WALL_BUDGET') return res.reason;
        this.stop(origin, 'ROBOTS_UNREACHABLE');
        return 'ROBOTS_UNREACHABLE';
      }
      const { status, headers } = res;
      if (status >= 300 && status < 400 && headers.location) {
        const next = checkUrl(new URL(headers.location, url).href);
        if (!next.ok || isForbiddenPath(next.url) || !sameSite(next.url, url)) { this.robots.set(origin, parseRobots('', ROBOTS_TOKEN)); return undefined; }
        url = next.url;
        continue;
      }
      if (status >= 500) { this.stop(origin, 'ROBOTS_UNREACHABLE'); return 'ROBOTS_UNREACHABLE'; }
      if (status === 401 || status === 403) { this.stop(origin, 'BLOCKED'); return 'BLOCKED'; }
      if (status === 429) {
        this.stats.retryAfterMs = Math.max(this.stats.retryAfterMs, this.retryAfter(headers['retry-after']) ?? 0);
        this.stop(origin, 'THROTTLED');
        return 'THROTTLED';
      }
      this.robots.set(origin, parseRobots(status >= 200 && status < 300 ? decode(res) : '', ROBOTS_TOKEN));
      return undefined;
    }
    this.robots.set(origin, parseRobots('', ROBOTS_TOKEN));
    return undefined;
  }

  private async send(url: URL, opts: GetOptions): Promise<TransportResponse | { reason: string }> {
    const wait = Math.max(0, (this.lastAt.get(url.origin) ?? -Infinity) + LIMITS.minIntervalMs - this.clock.now());
    if (this.remainingFetches() <= 0) { this.caps.add('FETCH_BUDGET'); return { reason: 'FETCH_BUDGET' }; }
    if (this.remainingMs() - wait <= 0) { this.caps.add('WALL_BUDGET'); return { reason: 'WALL_BUDGET' }; }
    if (opts.deadline !== undefined && this.clock.now() + wait >= opts.deadline) return { reason: 'RENDER_BUDGET' };
    if (wait > 0) await this.clock.sleep(wait);
    this.lastAt.set(url.origin, this.clock.now());
    this.stats.fetches++;
    try {
      return await this.transport.request(url, {
        maxBytes: opts.maxBytes ?? LIMITS.maxHtmlBytes, accept: opts.accept,
        timeoutMs: Math.max(1, Math.min(LIMITS.requestTimeoutMs, this.remainingMs(), (opts.deadline ?? Infinity) - this.clock.now())),
      });
    } catch (e) {
      this.stats.errors++;
      const m = e instanceof Error ? e.message : '';
      return { reason: m === 'TIMEOUT' ? 'TIMEOUT' : m.startsWith('EGRESS_DENIED:') ? m.slice(14) : 'NETWORK_ERROR' };
    }
  }

  private retryAfter(v: string | undefined): number | undefined {
    if (!v) return undefined;
    if (/^\d+$/.test(v.trim())) return Number(v) * 1000;
    const t = Date.parse(v);
    return Number.isNaN(t) ? undefined : Math.max(0, t - this.clock.now());
  }
}

function decode(res: TransportResponse): string {
  const type = res.headers['content-type'] ?? '';
  const label = type.match(/charset=["']?([\w-]+)/i)?.[1] ?? res.body.subarray(0, 1024).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)|<\?xml[^>]+encoding=["']([\w-]+)/i)?.slice(1).find(Boolean) ?? 'utf-8';
  try { return new TextDecoder(label).decode(res.body); } catch { return new TextDecoder().decode(res.body); }
}

function isChallenge(status: number, headers: Record<string, string>, body: string): boolean {
  if (headers['cf-mitigated'] === 'challenge') return true;
  const head = body.slice(0, 20_000);
  if (/<title>\s*(just a moment|attention required|access denied|verify you are human|are you a robot|security check)/i.test(head)) return true;
  // Challenge scripts also ship on ordinary pages, so markers count only on tiny pages or error statuses.
  return (status >= 400 || body.length < 6_000) && /cdn-cgi\/challenge-platform\/h\/|_cf_chl_opt|geo\.captcha-delivery\.com|px-captcha|_Incapsula_Resource/i.test(head);
}
