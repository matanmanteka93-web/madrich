/**
 * Local demo: web server, worker and an in-memory Postgres in one process.
 * By default it serves two fictional stores from test fixtures and makes no outside requests.
 * Set DEMO_LIVE=1 to scan real public stores instead.
 */
import { createServer } from 'node:http';
import next from 'next';
import { openPglite, setDb } from '../src/db/client';
import { migrate } from '../src/db/schema';
import { HttpsTransport, type Transport } from '../src/net/transport';
import { ChromiumRenderer } from '../src/render/chromium';
import { processNext } from '../src/worker/queue';
import { demoRoutes } from '../test/fixtures/demo';

const port = Number(process.env.PORT ?? 3000), live = process.env.DEMO_LIVE === '1';
const db = await openPglite();
await migrate(db);
setDb(db);

const routes = demoRoutes();
const fixtures: Transport = {
  async request(url, { maxBytes }) {
    const hit = routes[url.href], body = Buffer.from(typeof hit === 'string' ? hit : 'not found');
    const type = /\.xml$/.test(url.pathname) ? 'application/xml' : /\.js$/.test(url.pathname) ? 'text/javascript' : 'text/html; charset=utf-8';
    return { status: hit === undefined ? 404 : 200, headers: { 'content-type': type }, body: body.subarray(0, maxBytes), truncated: body.length > maxBytes };
  },
};
const app = next({ dev: false, port, hostname: '127.0.0.1' });
await app.prepare();
const handle = app.getRequestHandler();
const server = createServer((q, s) => { void handle(q, s); });
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Stop the other program, or run PORT=3001 npm run demo.` : `Could not start: ${e.code}`);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Demo on http://127.0.0.1:${port}`);
  console.log(live ? 'Live mode: scans read real public stores.' : 'Try shop.example.com (Shopify) or woo.example.org (WooCommerce). Nothing leaves this computer.');
});

const renderer = new ChromiumRenderer();
let running = true;
const stop = async () => { if (!running) return; running = false; server.close(); await renderer.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
while (running) {
  const busy = await processNext(db, { workerId: 'demo', transport: live ? new HttpsTransport() : fixtures, renderer }).catch((e) => { console.error(`worker error: ${e?.name}`); return false; });
  if (!busy) await new Promise((r) => setTimeout(r, 300));
}
