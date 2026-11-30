/**
 * Records the TON DNS fixtures of the name tests from TonAPI, ONCE (uses TONAPI_API_KEY when present).
 * Run manually: `pnpm --filter @defigents/ton record-fixtures:names`. Only public, well-known names.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { TonDnsResolver } from '../src/index.ts';
import { TON_TEST_NAMES } from '../src/test-wallets.ts';

const rawKey = process.env.TONAPI_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const http = new HttpClient(new ProviderGate('tonapi', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const resolver = new TonDnsResolver({ apiKey, http });
for (const name of [TON_TEST_NAMES.known, TON_TEST_NAMES.unknown]) {
  console.warn(`${name}: ${(await resolver.resolve(name)) ?? 'not found'}`);
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'tonapi-dns.json'), `${preciseJson(recorder.exchanges, 2)}\n`);
console.warn('saved fixtures/tonapi-dns.json');
