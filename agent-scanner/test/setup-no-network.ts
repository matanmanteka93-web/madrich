// Default network deny: any socket that is not loopback fails the test run loudly.
import net from 'node:net';
import dns from 'node:dns';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const realConnect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === 'object' && first ? (first.host ?? 'localhost') : typeof args[1] === 'string' ? args[1] : 'localhost';
  const isPipe = typeof first === 'object' && first && 'path' in first && first.path;
  if (!isPipe && typeof first === 'object' && first?.lookup && !LOOPBACK.has(host)) {
    // Pinned connections resolve through their own lookup, so police the address it returns.
    const inner = first.lookup;
    first.lookup = (h: string, o: any, cb: any) => inner(h, o, (e: any, a: any, f: any) => {
      const ip = Array.isArray(a) ? a[0]?.address : a;
      return e ? cb(e) : LOOPBACK.has(ip) ? cb(null, a, f) : cb(new Error(`Network denied in tests: ${ip}`));
    });
  } else if (!isPipe && !LOOPBACK.has(host)) throw new Error(`Network denied in tests: ${host}`);
  return (realConnect as any).apply(this, args);
} as any;

const deny = (host: string) => new Error(`DNS denied in tests: ${host}`);
const realLookup = dns.lookup;
(dns as any).lookup = (host: string, ...rest: any[]) => {
  if (LOOPBACK.has(host)) return (realLookup as any)(host, ...rest);
  const cb = rest.at(-1);
  cb(deny(host));
};
dns.promises.lookup = (async (host: string) => { throw deny(host); }) as any;
