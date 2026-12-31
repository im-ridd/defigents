import { resolve } from 'node:path';
import type { NextConfig } from 'next';

/**
 * The browser only ever talks to this origin: `/api/*` is proxied to the Fastify API, so the
 * session cookie stays first-party with SameSite=Strict. In production nginx routes `/api` straight to the API container.
 */
const apiOrigin = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
];

/** Docker image (ADR 0013): a self-contained server traced from the monorepo root (build runs in apps/web). */
const standalone = process.env.NEXT_STANDALONE === '1';

const config: NextConfig = {
  reactStrictMode: true,
  ...(standalone ? { output: 'standalone', outputFileTracingRoot: resolve(process.cwd(), '../..') } : {}),
  poweredByHeader: false,
  transpilePackages: ['@defigents/api-contract', '@defigents/eye-test'],
  rewrites() {
    return Promise.resolve([{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }]);
  },
  /** Pages that moved: Smart Money, now Market; the activity log into Security; the addresses the Lab and its bots had before they moved under Agents; the query goes along. */
  redirects() {
    return Promise.resolve([
      // Single traders are not shown any more: their old links, first of all.
      { source: '/:section(smart-money|market)/trader', destination: '/market?tab=coins', permanent: false },
      { source: '/smart-money/:path*', destination: '/market/:path*', permanent: false },
      { source: '/audit', destination: '/security', permanent: false },
      { source: '/agents/lab', destination: '/agents?tab=lab', permanent: false },
      { source: '/agents/bots', destination: '/agents?tab=lab', permanent: false },
      { source: '/agents/bots/bot', destination: '/agents/bot', permanent: false },
    ]);
  },
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: securityHeaders }]);
  },
};

export default config;
