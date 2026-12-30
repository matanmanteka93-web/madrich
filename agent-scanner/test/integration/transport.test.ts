import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { HttpsTransport } from '@/net/transport';

let server: https.Server, port = 0, cert = '', dir = ''; const seen: any[] = [];
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scanner-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '2', '-subj', '/CN=shop.example.com', '-addext', 'subjectAltName=DNS:shop.example.com'], { stdio: 'ignore' });
  cert = readFileSync(join(dir, 'c'), 'utf8');
  server = https.createServer({ key: readFileSync(join(dir, 'k')), cert }, (q, s) => {
    seen.push({ method: q.method, url: q.url, headers: q.headers });
    if (q.url === '/gz') { s.setHeader('content-encoding', 'gzip'); s.end(gzipSync('hello')); }
    else if (q.url === '/bomb') { s.setHeader('content-encoding', 'gzip'); s.end(gzipSync(Buffer.alloc(20_000_000))); }
    else if (q.url === '/slow') { /* never answers */ }
    else { s.setHeader('set-cookie', 'a=b'); s.writeHead(302, { location: 'https://evil.example.net/' }); s.end(); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });

const opts = { maxBytes: 1000, timeoutMs: 3000 };
const local = () => new HttpsTransport({ resolve: async () => [{ address: '127.0.0.1', family: 4 }], isAllowedIp: () => true, tls: { port, ca: cert } });

test('refuses names that resolve to private addresses, even in a mixed answer', async () => {
  const at = (...a: string[]) => new HttpsTransport({ resolve: async () => a.map((address) => ({ address, family: 4 })), tls: { port, ca: cert } }).request(new URL('https://shop.example.com/'), opts);
  await expect(at('127.0.0.1')).rejects.toThrow('NON_PUBLIC_ADDRESS');
  await expect(at('8.8.8.8', '169.254.169.254')).rejects.toThrow('NON_PUBLIC_ADDRESS');
  await expect(new HttpsTransport().request(new URL('http://shop.example.com/'), opts)).rejects.toThrow('NOT_HTTPS');
  expect(seen).toEqual([]);
});

test('checks the connected address, not just the DNS answer', async () => {
  let calls = 0;
  const t = new HttpsTransport({ resolve: async () => [{ address: '127.0.0.1', family: 4 }], isAllowedIp: () => ++calls === 1, tls: { port, ca: cert } });
  await expect(t.request(new URL('https://shop.example.com/'), opts)).rejects.toThrow('NON_PUBLIC_ADDRESS');
});

test('sends a plain GET with no cookies, does not follow redirects, drops set-cookie', async () => {
  const r = await local().request(new URL('https://shop.example.com/r?x=1'), opts);
  expect(r.status).toBe(302);
  expect(r.headers['set-cookie']).toBeUndefined();
  const q = seen.at(-1);
  expect(q).toMatchObject({ method: 'GET', url: '/r?x=1' });
  expect(q.headers.cookie ?? q.headers.authorization).toBeUndefined();
  expect(q.headers['user-agent']).toContain('AgentReadinessScanner');
});

test('decompresses within the uncompressed cap and stops bombs and stalls', async () => {
  expect((await local().request(new URL('https://shop.example.com/gz'), opts)).body.toString()).toBe('hello');
  const bomb = await local().request(new URL('https://shop.example.com/bomb'), opts);
  expect(bomb.truncated).toBe(true);
  expect(bomb.body.length).toBeLessThanOrEqual(1000);
  await expect(local().request(new URL('https://shop.example.com/slow'), { ...opts, timeoutMs: 300 })).rejects.toThrow('TIMEOUT');
});
