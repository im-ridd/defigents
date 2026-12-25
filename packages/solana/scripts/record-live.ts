/**
 * Records the fixture of the live look at a wallet (ADR 0052), calling the public Solana RPC ONCE.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:live` (no key).
 * Only a public, well-known address is used (an exchange hot wallet), never the user's wallets.
 * Token account lists are cut to keep the fixture small.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOLANA_MAINNET, SOLANA_PUBLIC_RPC, SolanaLiveHoldings } from '../src/index.ts';
import { PUBLIC_SOLANA_WALLET } from '../src/test-wallet.ts';

const MAX_ACCOUNTS = 10;

type Json = Record<string, unknown>;

function cut(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Json;
  const result = body.result as Json | undefined;
  if (!result || !Array.isArray(result.value)) return exchange;
  const value = result.value.slice(0, MAX_ACCOUNTS);
  return { ...exchange, response: { ...exchange.response, body: { ...body, result: { ...result, value } } } };
}

const recorder = recordingFetch([]);
const reader = new SolanaLiveHoldings({
  id: 'solana-live',
  http: new HttpClient(new ProviderGate('solana-live', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 }), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  }),
  url: SOLANA_PUBLIC_RPC,
});
const held = await reader.liveHoldings({
  wallet: walletAddress('solana', PUBLIC_SOLANA_WALLET),
  chain: SOLANA_MAINNET,
  tokens: [],
});
console.warn(`assets read: ${String(held.size)}`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'solana-live.json'), `${preciseJson(recorder.exchanges.map(cut), 2)}\n`);
console.warn('saved fixtures/solana-live.json');
