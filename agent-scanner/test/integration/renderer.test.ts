import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { extractPage } from '@/extract/page';
import { bindPrimary } from '@/extract/primary';
import { FetchSession } from '@/net/session';
import { ChromiumRenderer } from '@/render/chromium';
import { FakeClock, FixtureTransport, scan } from '../fixtures/harness';
import { ld, mugMarkup, mugRaw, SHOP, shopRoutes } from '../fixtures/stores';

const renderer = new ChromiumRenderer();
let canary: http.Server, port = 0; const hits: string[] = [];
beforeAll(async () => { canary = http.createServer((q, s) => { hits.push(q.url!); s.end('x'); }); await new Promise<void>((r) => canary.listen(0, '127.0.0.1', r)); port = (canary.address() as AddressInfo).port; });
afterAll(async () => { await renderer.close(); canary.close(); });

const url = `${SHOP}/products/mug`;
const inject = `const s=document.createElement('script');s.type='application/ld+json';s.textContent=${JSON.stringify(JSON.stringify({ '@context': 'https://schema.org', ...mugMarkup }))};document.head.append(s);`;
function setup(routes: Record<string, string> = {}) {
  const clock = new FakeClock(), transport = new FixtureTransport({ [`${SHOP}/robots.txt`]: 'User-agent: *\nDisallow: /secret', ...routes }, clock);
  return { transport, session: new FetchSession({ transport, clock, origin: SHOP }) };
}

test('runs same-origin scripts through the session and sees injected markup', async () => {
  const { session, transport } = setup({ [`${SHOP}/app.js`]: inject });
  const r = await renderer.render({ url, html: '<html><head><title>Mug</title></head><body><h1>Mug</h1><script src="/app.js"></script></body></html>', session, budgetMs: 8000 });
  expect(r).toMatchObject({ ok: true, incomplete: [] });
  expect(bindPrimary(extractPage((r as any).html, url)).state).toBe('found');
  expect(transport.log.map((l) => l.url)).toEqual([`${SHOP}/robots.txt`, `${SHOP}/app.js`]);
});

test('blocks every other destination, method and route before any request', async () => {
  const { session, transport } = setup();
  const html = `<html><head><title>Mug</title>
  <script src="https://evil.example.net/x.js"></script><script src="https://www.googletagmanager.com/gtm.js"></script><script src="/secret/a.js"></script>
  <link rel="stylesheet" href="https://evil.example.net/x.css"><meta http-equiv="refresh" content="1;url=https://evil.example.net/"></head>
  <body><h1>Mug</h1><img src="http://127.0.0.1:${port}/img"><iframe src="http://127.0.0.1:${port}/frame"></iframe>
  <form id="f" method="post" action="/cart/add"><input name="id" value="1"></form>
  <script>
    fetch('/cart/add',{method:'POST',body:'id=1'}).catch(()=>{}); fetch('/cart.js').catch(()=>{}); fetch('http://127.0.0.1:${port}/fetch',{mode:'no-cors'}).catch(()=>{});
    navigator.sendBeacon('http://127.0.0.1:${port}/beacon','x'); try{new WebSocket('ws://127.0.0.1:${port}/ws')}catch{} try{new WebSocket('wss://evil.example.net/ws')}catch{}
    navigator.serviceWorker&&navigator.serviceWorker.register('/sw.js').catch(()=>{}); window.open('http://127.0.0.1:${port}/popup');
    try{new EventSource('http://127.0.0.1:${port}/sse')}catch{}
    document.getElementById('f').submit(); setTimeout(()=>{location.href='http://127.0.0.1:${port}/nav'},50);
  </script></body></html>`;
  const r = await renderer.render({ url, html, session, budgetMs: 5000 });
  await new Promise((s) => setTimeout(s, 200));
  expect(hits).toEqual([]);
  expect(transport.log.map((l) => l.url)).toEqual([`${SHOP}/robots.txt`]);
  expect(r.ok).toBe(true);
  expect((r as any).html).toContain('<h1>Mug</h1>');
  expect((r as any).incomplete.join()).toMatch(/evil\.example\.net/);
  expect((r as any).incomplete.join()).not.toMatch(/googletagmanager|cart/);
});

test('blocked same-origin data requests are reported as incomplete', async () => {
  const { session } = setup();
  const r = await renderer.render({ url, html: `<html><body><h1>Mug</h1><script>fetch('/api/product/1').catch(()=>{})</script></body></html>`, session, budgetMs: 4000 });
  expect((r as any).incomplete.join()).toMatch(/data request/);
});

test('a runaway script cannot exceed the budget, and the renderer survives it', async () => {
  const { session } = setup();
  const t = Date.now();
  const r = await renderer.render({ url, html: '<html><body><script>while(true){}</script></body></html>', session, budgetMs: 1500 });
  expect(Date.now() - t).toBeLessThan(5000);
  expect(r.ok).toBe(false);
  expect(await renderer.render({ url, html: '<html><body><h1>ok</h1></body></html>', session, budgetMs: 4000 })).toMatchObject({ ok: true });
});

test('end to end: a render-only store passes A1 and fails A2 in real Chromium', async () => {
  const routes = shopRoutes({ mug: mugRaw }, { [`${SHOP}/cdn/shop/t/1/assets/theme.js`]: '', [`${SHOP}/cdn/shop/t/1/assets/schema.js`]: inject });
  const r = await scan(routes, { storeUrl: SHOP }, {}, renderer as any);
  expect(r.brief('A1')).toBe('PASS PRODUCT_FOUND');
  expect(r.brief('A2')).toBe('FAIL PRODUCT_ONLY_AFTER_JS');
  void ld;
});
