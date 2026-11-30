/**
 * Records the Solana history fixtures, calling Helius ONCE: two steps of SolanaHistory with tiny pages
 * on a public, well-known wallet (an exchange hot wallet, never the user's).
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:history` (key from the root .env).
 * The key becomes `test-key` before anything is written.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { heliusRpcUrl, SOLANA_MAINNET, SolanaHistory } from '../src/index.ts';
import { PUBLIC_SOLANA_WALLET } from '../src/test-wallet.ts';

const PAGE = 3;
const key = process.env.HELIUS_API_KEY;
if (!key) throw new Error('HELIUS_API_KEY missing in .env');

const recorder = recordingFetch([key, encodeURIComponent(key)]);
const history = new SolanaHistory({
  id: 'helius-history',
  http: new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  }),
  url: heliusRpcUrl(key),
  pageSize: PAGE,
});
const wallet = walletAddress('solana', PUBLIC_SOLANA_WALLET);
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: SOLANA_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: SOLANA_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'helius-history.json'),
  `${preciseJson({ pageSize: PAGE, states: { first: first.state }, exchanges: recorder.exchanges }, 2)}\n`,
);
console.warn('saved fixtures/helius-history.json');
