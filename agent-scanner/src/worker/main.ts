import { randomUUID } from 'node:crypto';
import { getDb } from '../db/client';
import { HttpsTransport } from '../net/transport';
import { ChromiumRenderer } from '../render/chromium';
import { processNext, purgeExpired } from './queue';

const db = getDb(), renderer = new ChromiumRenderer(), transport = new HttpsTransport(), workerId = randomUUID();
let running = true, lastPurge = 0;
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { running = false; });
console.log('worker ready');
while (running) {
  let busy = false;
  try {
    if (Date.now() - lastPurge > 3_600_000) { await purgeExpired(db, Date.now()); lastPurge = Date.now(); }
    busy = await processNext(db, { workerId, transport, renderer });
  } catch (e) { console.error(`worker error: ${e instanceof Error ? e.name : 'unknown'}`); }
  if (!busy) await new Promise((r) => setTimeout(r, 1_000));
}
await renderer.close();
await db.close();
