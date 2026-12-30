import { lookup as dnsLookup } from 'node:dns/promises';
import https from 'node:https';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { USER_AGENT } from '../config';
import { checkUrl, isPublicIp } from './policy';

export interface TransportResponse { status: number; headers: Record<string, string>; body: Buffer; truncated: boolean }
export interface TransportOptions { maxBytes: number; timeoutMs: number; accept?: string }
/** The single way out of the process. It performs one GET and never follows redirects. */
export interface Transport { request(url: URL, opts: TransportOptions): Promise<TransportResponse> }

export class EgressDenied extends Error { constructor(readonly reason: string) { super(`EGRESS_DENIED:${reason}`); } }

export interface HttpsTransportDeps {
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
  isAllowedIp?: (ip: string) => boolean;
  /** Tests only: extra TLS/connection options such as a CA and port. */
  tls?: https.RequestOptions;
}

export class HttpsTransport implements Transport {
  constructor(private readonly deps: HttpsTransportDeps = {}) {}

  async request(url: URL, opts: TransportOptions): Promise<TransportResponse> {
    const check = checkUrl(url);
    if (!check.ok) throw new EgressDenied(check.reason);
    const allowed = this.deps.isAllowedIp ?? isPublicIp;
    const deadline = AbortSignal.timeout(opts.timeoutMs);
    const resolve = this.deps.resolve ?? ((h: string) => dnsLookup(h, { all: true, verbatim: true }));
    const addrs = await Promise.race([
      resolve(url.hostname),
      new Promise<never>((_, rej) => deadline.addEventListener('abort', () => rej(new Error('TIMEOUT')), { once: true })),
    ]);
    // One private answer poisons the whole set: do not pick a "good" one out of a rebinding response.
    if (!addrs.length || addrs.some((a) => !allowed(a.address))) throw new EgressDenied('NON_PUBLIC_ADDRESS');
    const pinned = addrs[0]!;

    return new Promise((done, fail) => {
      const req = https.request({
        ...this.deps.tls,
        method: 'GET', hostname: url.hostname, servername: url.hostname, port: this.deps.tls?.port ?? 443,
        path: `${url.pathname}${url.search}`, agent: false, signal: deadline,
        headers: { host: url.host, 'user-agent': USER_AGENT, accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5', 'accept-encoding': 'gzip, br, deflate' },
        lookup: (_h, o: any, cb: any) => (o?.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family)),
      });
      req.on('socket', (s) => s.once('secureConnect', () => {
        if (!s.remoteAddress || !allowed(s.remoteAddress)) req.destroy(new EgressDenied('NON_PUBLIC_ADDRESS'));
      }));
      req.on('error', (e) => fail(e.name === 'AbortError' || deadline.aborted ? new Error('TIMEOUT') : e));
      req.on('response', (res) => {
        const headers = Object.fromEntries(Object.entries(res.headers).filter(([k]) => k !== 'set-cookie').map(([k, v]) => [k, String(v)]));
        const status = res.statusCode ?? 0;
        const enc = (headers['content-encoding'] ?? '').toLowerCase();
        const decoder = enc === 'gzip' || enc === 'x-gzip' ? createGunzip() : enc === 'br' ? createBrotliDecompress() : enc === 'deflate' ? createInflate() : null;
        const stream: Readable = decoder ? res.pipe(decoder) : res;
        const chunks: Buffer[] = []; let size = 0, over = false;
        res.on('error', fail);
        stream.on('data', (c: Buffer) => {
          if (over) return;
          size += c.length;
          if (size > opts.maxBytes) { over = true; done({ status, headers, body: Buffer.concat(chunks), truncated: true }); req.destroy(); return; }
          chunks.push(c);
        });
        stream.on('error', (e) => { if (!over) fail(e); });
        stream.on('end', () => { if (!over) done({ status, headers, body: Buffer.concat(chunks), truncated: false }); });
      });
      req.end();
    });
  }
}
