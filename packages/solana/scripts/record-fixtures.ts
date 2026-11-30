/**
 * Records the fixtures of the contract tests, calling Helius RPC ONCE.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures` (key from the root .env).
 * Only a public, well-known address is used (an exchange hot wallet, never the user's wallets).
 * The key becomes `test-key`; token account lists are cut to keep fixtures small.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { heliusRpcUrl, SOLANA_MAINNET, SolanaRpcActivity, SolanaRpcBalances } from '../src/index.ts';
import { PUBLIC_SOLANA_WALLET } from '../src/test-wallet.ts';

const MAX_ACCOUNTS = 25;

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

type Json = Record<string, unknown>;

function cut(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Json;
  const result = body.result as Json | undefined;
  if (!result || !Array.isArray(result.value)) return exchange;
  return {
    ...exchange,
    response: {
      ...exchange.response,
      body: { ...body, result: { ...result, value: result.value.slice(0, MAX_ACCOUNTS) } },
    },
  };
}

const key = process.env.HELIUS_API_KEY;
if (!key) throw new Error('HELIUS_API_KEY mancante nel file .env');
const wallet = walletAddress('solana', PUBLIC_SOLANA_WALLET);
const http = (fetch: (url: string, init: RequestInit) => Promise<Response>): HttpClient =>
  new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });

const balances = recordingFetch([key, encodeURIComponent(key)]);
const report = await new SolanaRpcBalances({
  id: 'helius-rpc',
  http: http(balances.fetch),
  url: heliusRpcUrl(key),
}).getBalances({
  wallet,
  chains: [SOLANA_MAINNET],
});
console.warn(`saldi: ${report.balances.length}, fallite: ${report.failed.map((f) => f.reason).join('; ')}`);
save('helius-rpc-balances.json', balances.exchanges.map(cut));

const activity = recordingFetch([key, encodeURIComponent(key)]);
const active = await new SolanaRpcActivity({
  id: 'helius-rpc',
  http: http(activity.fetch),
  url: heliusRpcUrl(key),
}).getActivity({
  wallet,
  chains: [SOLANA_MAINNET],
});
console.warn(`attiva: ${active.active.length}, fallite: ${active.failed.length}`);
save('helius-rpc-activity.json', activity.exchanges);
