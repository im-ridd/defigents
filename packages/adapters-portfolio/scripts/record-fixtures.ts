/**
 * Records the fixtures of the contract tests, calling Alchemy Portfolio and Zerion ONCE.
 * Run manually: `pnpm --filter @defigents/adapters-portfolio record-fixtures` (keys from the root .env).
 * Only a public, well-known address is used (never the user's wallets). Keys become `test-key`.
 * Responses are shortened (first page, at most 25 tokens) to keep fixtures small and readable.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOLANA_MAINNET } from '@defigents/solana';
import { AlchemyPortfolioBalances, HeliusDasBalances, ZerionBalances } from '../src/index.ts';

const PUBLIC_WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
/** Public exchange hot wallet, the same as in packages/solana. */
const PUBLIC_SOLANA_WALLET = walletAddress('solana', '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
const CHAINS = [evmChainId(1), evmChainId(42161), evmChainId(8453)];
const MAX_TOKENS = 25;

function requireKey(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} mancante nel file .env`);
  return value;
}

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

/** Keeps the first page of each paginated request and cuts its list. */
function shorten(
  exchanges: RecordedExchange[],
  cut: (body: unknown, exchange: RecordedExchange) => unknown,
  isNextPage: (e: RecordedExchange) => boolean,
): RecordedExchange[] {
  return exchanges
    .filter((e) => !isNextPage(e))
    .map((e) => ({ ...e, response: { ...e.response, body: cut(e.response.body, e) } }));
}

type Json = Record<string, unknown>;

const alchemyKey = requireKey('ALCHEMY_API_KEY');
const alchemy = recordingFetch([alchemyKey]);
const alchemyReport = await new AlchemyPortfolioBalances({
  apiKey: alchemyKey,
  http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), { fetch: alchemy.fetch }),
}).getBalances({ wallet: PUBLIC_WALLET, chains: CHAINS });
console.warn(`alchemy: saldi ${alchemyReport.balances.length}, chain fallite ${alchemyReport.failed.length}`);
save(
  'alchemy-portfolio.json',
  shorten(
    alchemy.exchanges,
    (body) => {
      const data = (body as Json).data as Json;
      return {
        ...(body as Json),
        data: { ...data, tokens: (data.tokens as unknown[]).slice(0, MAX_TOKENS), pageKey: null },
      };
    },
    (e) => typeof e.request.body === 'object' && e.request.body !== null && 'pageKey' in e.request.body,
  ),
);

const zerionKey = requireKey('ZERION_API_KEY');
const zerion = recordingFetch([zerionKey]);
const zerionReport = await new ZerionBalances({
  apiKey: zerionKey,
  http: new HttpClient(new ProviderGate('zerion', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
    fetch: zerion.fetch,
  }),
}).getBalances({ wallet: PUBLIC_WALLET, chains: CHAINS });
console.warn(`zerion: saldi ${zerionReport.balances.length}, chain fallite ${zerionReport.failed.length}`);
let positionsSeen = false;
save(
  'zerion.json',
  shorten(
    zerion.exchanges,
    (body, exchange) => {
      const json = body as Json;
      if (!exchange.request.url.includes('/positions/')) return json;
      return {
        ...json,
        data: (json.data as unknown[]).slice(0, MAX_TOKENS * 2),
        links: { ...(json.links as Json), next: null },
      };
    },
    (e) => {
      if (!e.request.url.includes('/positions/')) return false;
      const later = positionsSeen;
      positionsSeen = true;
      return later;
    },
  ),
);

// Solana: Helius DAS (first page only, cut) and Zerion on the same public wallet.
const heliusKey = requireKey('HELIUS_API_KEY');
const helius = recordingFetch([heliusKey, encodeURIComponent(heliusKey)]);
const heliusReport = await new HeliusDasBalances({
  apiKey: heliusKey,
  http: new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY), { fetch: helius.fetch, preciseIntegers: true }),
}).getBalances({ wallet: PUBLIC_SOLANA_WALLET, chains: [SOLANA_MAINNET] });
console.warn(`helius: saldi ${heliusReport.balances.length}, chain fallite ${heliusReport.failed.length}`);
save(
  'helius-das.json',
  shorten(
    helius.exchanges,
    (body) => {
      const json = body as Json;
      const result = json.result as Json;
      return { ...json, result: { ...result, items: (result.items as unknown[]).slice(0, MAX_TOKENS) } };
    },
    (e) => (e.request.body as { params?: { page?: number } } | undefined)?.params?.page !== 1,
  ),
);

const zerionSolana = recordingFetch([zerionKey]);
const zerionSolanaReport = await new ZerionBalances({
  apiKey: zerionKey,
  http: new HttpClient(new ProviderGate('zerion', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
    fetch: zerionSolana.fetch,
  }),
}).getBalances({ wallet: PUBLIC_SOLANA_WALLET, chains: [SOLANA_MAINNET] });
console.warn(
  `zerion solana: saldi ${zerionSolanaReport.balances.length}, chain fallite ${zerionSolanaReport.failed.length}`,
);
let solanaPositionsSeen = false;
save(
  'zerion-solana.json',
  shorten(
    zerionSolana.exchanges,
    (body, exchange) => {
      const json = body as Json;
      if (!exchange.request.url.includes('/positions/')) return json;
      return {
        ...json,
        data: (json.data as unknown[]).slice(0, MAX_TOKENS * 2),
        links: { ...(json.links as Json), next: null },
      };
    },
    (e) => {
      if (!e.request.url.includes('/positions/')) return false;
      const later = solanaPositionsSeen;
      solanaPositionsSeen = true;
      return later;
    },
  ),
);
