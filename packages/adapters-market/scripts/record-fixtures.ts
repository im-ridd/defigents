/**
 * Records the market context fixtures from public APIs (no key needed): one file per source,
 * `{ recordedAt, exchanges }`. DefiLlama's stablecoin chart is cut to its last 40 days and to the
 * fields read; Polymarket's events to the fields read.
 *
 * Polymarket does not answer from every network: when it does not, save its answer elsewhere
 * (`curl -s "<POLYMARKET_FED_URL>" > poly.json`) and pass it: `... record-fixtures --polymarket=poly.json`.
 * Run manually: `pnpm --filter @defigents/adapters-market record-fixtures`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { MarketMetricsProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock } from '@defigents/providers';
import { parsePreciseJson, preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  BinanceFutures,
  BybitAccountRatio,
  DefiLlamaStablecoins,
  DeribitVolatility,
  FearGreedIndex,
  POLYMARKET_FED_URL,
  PolymarketFed,
} from '../src/index.ts';

const STABLECOIN_DAYS_KEPT = 40;
const recordedAt = Date.now();
const clock: Clock = { now: () => recordedAt, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });

function save(file: string, exchanges: readonly RecordedExchange[]): void {
  const data = { recordedAt: new Date(recordedAt).toISOString(), exchanges };
  writeFileSync(resolve(dir, `${file}.json`), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}.json (${String(exchanges.length)} requests)`);
}

async function record(
  file: string,
  create: (http: HttpClient) => MarketMetricsProvider,
  trim: (body: unknown) => unknown = (body) => body,
): Promise<void> {
  const recorder = recordingFetch([]);
  const http = new HttpClient(new ProviderGate(file, { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
    fetch: recorder.fetch,
    timeoutMs: 60_000,
  });
  const figures = await create(http).metrics();
  console.warn(`${file}: ${String(figures.length)} figures`);
  save(
    file,
    recorder.exchanges.map((e) => ({ ...e, response: { ...e.response, body: trim(e.response.body) } })),
  );
}

function trimStablecoins(body: unknown): unknown {
  const days = body as { date: unknown; totalCirculatingUSD: unknown }[];
  return days.slice(-STABLECOIN_DAYS_KEPT).map((d) => ({ date: d.date, totalCirculatingUSD: d.totalCirculatingUSD }));
}

const MARKET_FIELDS = ['question', 'groupItemTitle', 'endDate', 'closed', 'active', 'outcomes', 'outcomePrices'];
function trimEvents(body: unknown): unknown {
  const pick = (row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
    Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
  return (body as Record<string, unknown>[]).map((event) => ({
    ...pick(event, ['title', 'slug', 'endDate', 'closed', 'active']),
    markets: (event.markets as Record<string, unknown>[]).map((m) => pick(m, MARKET_FIELDS)),
  }));
}

await record('binance-futures', (http) => new BinanceFutures({ http }));
await record('bybit-account-ratio', (http) => new BybitAccountRatio({ http }));
await record('fear-greed', (http) => new FearGreedIndex({ http }));
await record('deribit-dvol', (http) => new DeribitVolatility({ http, clock }));
await record('defillama-stablecoins', (http) => new DefiLlamaStablecoins({ http }), trimStablecoins);

const saved = process.argv.find((a) => a.startsWith('--polymarket='))?.slice('--polymarket='.length);
if (saved === undefined) {
  await record('polymarket-fed', (http) => new PolymarketFed({ http, clock }), trimEvents);
} else {
  const body = trimEvents(parsePreciseJson(readFileSync(saved, 'utf8')));
  save('polymarket-fed', [{ request: { method: 'GET', url: POLYMARKET_FED_URL }, response: { status: 200, body } }]);
}
