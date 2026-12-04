/**
 * Records the public fixtures of the exchanges (no key needed), ONCE: their spot tickers, cut to a
 * few coins. Private endpoints are never recorded: their answers are the user's balances; their
 * tests use answers built from the examples of each exchange's API documentation.
 * Run manually: `pnpm --filter @defigents/exchanges record-fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cexAssetId, type ExchangeId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { BinancePrices, BybitPrices, HtxPrices, OkxPrices, type ExchangePrices } from '../src/index.ts';

const KEPT = ['BTC', 'ETH', 'USDC', 'TRX'];
const pair = (text: string): string => text.toUpperCase().replace('-', '');
const kept = (text: string): boolean => KEPT.some((c) => pair(text) === `${c}USDT`);

/** Keeps the kept pairs of whatever list the answer holds. */
function cut(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Record<string, unknown>;
  const keep = (rows: unknown): unknown =>
    Array.isArray(rows) ? rows.filter((r: Record<string, string>) => kept(r.symbol ?? r.instId ?? '')) : rows;
  if (Array.isArray(body)) return { ...exchange, response: { ...exchange.response, body: keep(body) } };
  const result = body.result as { list?: unknown } | undefined;
  const next = result
    ? { ...body, result: { ...result, list: keep(result.list) } }
    : { ...body, data: keep(body.data) };
  return { ...exchange, response: { ...exchange.response, body: next } };
}

const providers: [ExchangeId, (http: HttpClient) => ExchangePrices][] = [
  ['htx', (http) => new HtxPrices({ http })],
  ['binance', (http) => new BinancePrices({ http })],
  ['bybit', (http) => new BybitPrices({ http })],
  ['okx', (http) => new OkxPrices({ http })],
];
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
for (const [exchange, create] of providers) {
  const recorder = recordingFetch([]);
  const http = new HttpClient(new ProviderGate(exchange, DEFAULT_GATE_POLICY), { fetch: recorder.fetch });
  const report = await create(http).getPrices({ assets: ['BTC', 'USDT'].map((s) => cexAssetId(exchange, s)) });
  console.warn(`${exchange}: prices ${String(report.prices.length)}`);
  writeFileSync(resolve(dir, `${exchange}-tickers.json`), `${preciseJson(recorder.exchanges.map(cut), 2)}\n`);
}
