import { chromium, type Browser, type Route } from 'playwright';
import { USER_AGENT } from '../config';
import { isForbiddenPath } from '../net/policy';
import type { FetchSession } from '../net/session';
import type { Renderer, RenderRequest, RenderResult } from './types';

/** Tag managers and analytics do not carry catalogue data, so blocking them does not make a render incomplete. */
const TRACKERS = /(^|\.)(googletagmanager\.com|google-analytics\.com|googleadservices\.com|doubleclick\.net|google\.com|gstatic\.com|facebook\.net|facebook\.com|hotjar\.com|clarity\.ms|bing\.com|tiktok\.com|pinimg\.com|snapchat\.com|sc-static\.net|segment\.com|sentry\.io|sentry-cdn\.com|newrelic\.com|nr-data\.net|cloudflareinsights\.com|recaptcha\.net|hcaptcha\.com|klaviyo\.com|intercom\.io|zdassets\.com|tawk\.to)$/;

const timeout = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('TIMEOUT')), Math.max(1, ms)); })]).finally(() => clearTimeout(t));
};

/**
 * Chromium never touches the network itself. Name resolution is disabled, the proxy points at a dead port,
 * and the only bytes it receives are fulfilled from the scan's FetchSession, which applies
 * scope, robots, pacing and the shared fetch budget.
 */
export class ChromiumRenderer implements Renderer {
  private browser: Promise<Browser> | undefined;
  private readonly cache = new WeakMap<FetchSession, Map<string, string>>();

  private launch(): Promise<Browser> {
    this.browser ??= chromium.launch({
      headless: true,
      chromiumSandbox: process.getuid?.() !== 0,
      proxy: { server: 'http://127.0.0.1:9', bypass: '<-loopback>' },
      args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-background-networking', '--no-pings', '--disable-features=Translate,OptimizationHints,MediaRouter'],
    });
    this.browser.catch(() => { this.browser = undefined; });
    return this.browser;
  }

  async render(req: RenderRequest): Promise<RenderResult> {
    const startedAt = Date.now(), end = startedAt + req.budgetMs, left = () => end - Date.now();
    const sessionDeadline = req.session.now() + req.budgetMs;
    const origin = new URL(req.url).origin, incomplete = new Set<string>();
    const cache = this.cache.get(req.session) ?? new Map<string, string>();
    this.cache.set(req.session, cache);
    let browser: Browser | undefined;
    try {
      browser = await timeout(this.launch(), Math.max(left(), 5_000));
      const context = await timeout(browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, userAgent: USER_AGENT, permissions: [], viewport: { width: 1280, height: 900 } }), left());
      const page = await timeout(context.newPage(), left());
      context.on('page', (p) => { if (p !== page) void p.close().catch(() => {}); });
      let served = false;

      const handle = async (route: Route) => {
        const r = route.request(), type = r.resourceType();
        let url: URL;
        try { url = new URL(r.url()); } catch { return route.abort('blockedbyclient'); }
        if (r.isNavigationRequest()) {
          if (!served && r.frame() === page.mainFrame() && r.url() === req.url) { served = true; return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: req.html }); }
          return route.abort('aborted');
        }
        if (type === 'script' && r.method() === 'GET') {
          if (url.origin !== origin) {
            if (!TRACKERS.test(url.hostname)) incomplete.add(`blocked cross-origin script (${url.hostname})`);
            return route.abort('blockedbyclient');
          }
          let body = cache.get(url.href);
          if (body === undefined) {
            const res = await req.session.get(url.href, { accept: '*/*', deadline: sessionDeadline });
            if (!res.ok) { if (res.reason !== 'NOT_FOUND') incomplete.add(`same-origin script not read (${res.reason})`); return route.abort('blockedbyclient'); }
            body = res.body;
            cache.set(url.href, body);
          }
          return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body });
        }
        if ((type === 'fetch' || type === 'xhr') && r.method() === 'GET' && url.origin === origin && !isForbiddenPath(url)) incomplete.add('blocked same-origin data request');
        return route.abort('blockedbyclient');
      };
      await context.route('**/*', (route) => handle(route).catch(() => {}));
      await context.routeWebSocket(/.*/, (ws) => { void ws.close(); });

      await page.goto(req.url, { waitUntil: 'load', timeout: Math.max(1, left() - 500) }).catch(() => { incomplete.add('page did not finish loading'); });
      if (left() > 900) await timeout(page.waitForTimeout(400), left());
      const html = await timeout(page.content(), Math.max(left(), 300));
      await timeout(context.close(), 2_000).catch(() => this.kill(browser));
      return { ok: true, html, incomplete: [...incomplete].slice(0, 10), ms: Date.now() - startedAt };
    } catch (e) {
      // A hung page can wedge its context; dropping the browser is the only reliable stop.
      await this.kill(browser);
      return { ok: false, reason: e instanceof Error && e.message === 'TIMEOUT' ? 'TIMEOUT' : 'RENDER_ERROR', ms: Date.now() - startedAt };
    }
  }

  private async kill(browser: Browser | undefined) {
    this.browser = undefined;
    if (browser) await timeout(browser.close(), 2_000).catch(() => {});
  }
  async close() { const b = await this.browser?.catch(() => undefined); await this.kill(b); }
}
