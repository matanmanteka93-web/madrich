import type { NextConfig } from 'next';
import path from 'node:path';

const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const config: NextConfig = {
  serverExternalPackages: ['pg', '@electric-sql/pglite', 'playwright', 'cheerio'],
  turbopack: { root: path.resolve(import.meta.dirname) },
  poweredByHeader: false,
  // Request logging would print report tokens, which are bearer credentials.
  logging: { incomingRequests: false },
  async headers() {
    const common = [
      { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Content-Security-Policy', value: csp },
    ];
    const hidden = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'private, no-store' }];
    return [{ source: '/:path*', headers: common }, { source: '/report/:path*', headers: hidden }];
  },
};
export default config;
