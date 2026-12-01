/**
 * Records the TON history fixture from TonAPI, ONCE (works without a key; uses TONAPI_API_KEY from
 * the root .env when present): two steps of TonApiHistory with tiny pages on TON Foundation's old
 * public wallet, never the user's wallets.
 * Run manually: `pnpm --filter @defigents/ton record-fixtures:history`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { TON_MAINNET, TonApiHistory } from '../src/index.ts';
import { TON_FOUNDATION } from '../src/test-wallets.ts';

const PAGE = 3;
const rawKey = process.env.TONAPI_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const history = new TonApiHistory({
  apiKey,
  http: new HttpClient(new ProviderGate('tonapi', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
    fetch: recorder.fetch,
    preciseIntegers: true,
  }),
  pageSize: PAGE,
});
const wallet = walletAddress('ton', TON_FOUNDATION);
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: TON_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: TON_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'tonapi-history.json'),
  `${preciseJson({ pageSize: PAGE, states: { first: first.state }, exchanges: recorder.exchanges.filter((e) => e.response.status === 200) }, 2)}\n`,
);
console.warn('saved fixtures/tonapi-history.json');
