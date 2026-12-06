/**
 * Records the market context fixtures from public APIs (no key needed): one file per source,
 * `{ recordedAt, exchanges }`. DefiLlama's stablecoin chart is cut to its last 40 days and to the
 * fields read; Polymarket's events to the fields read.
 *
 * Polymarket does not answer from every network: when it does not, save its answer elsewhere
 * (`curl -s "<POLYMARKET_FED_URL>" > poly.json`) and pass it: `... record-fixtures --polymarket=poly.json`.
 * Gate does not answer from every network either: `curl -s "<GATE_CONTRACTS_URL>" > gate.json` where it
 * does, then `--gate=gate.json`. The venue-wide lists (SM-2h) are cut to a few coins.
 * Run manually: `pnpm --filter @defigents/adapters-market record-fixtures [--only=okx-market,...]`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { MarketMetricsProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock } from '@defigents/providers';
import { parsePreciseJson, preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  AsterFunding,
  BinanceFutures,
  BinanceOpenInterest,
  BitgetMarket,
  BybitAccountRatio,
  BybitOpenInterest,
  DefiLlamaStablecoins,
  DeribitVolatility,
  DydxMarket,
  FearGreedIndex,
  GATE_CONTRACTS_URL,
  GateMarket,
  LighterFunding,
  OkxMarket,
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

/** The coins kept in the venue-wide lists: the majors, HYPE, and PEPE (counted by the thousand). */
const KEPT = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'HYPE', 'PEPE', '1000PEPE']);
/** `BTC`, `BTCUSDT`, `BTC-USDT-SWAP`, `BTC_USDT`, `1000PEPEUSDT`: the coin before its quote. */
const keptSymbol = (value: unknown): boolean =>
  typeof value === 'string' && KEPT.has((value.split(/[-_]/)[0] ?? '').replace(/USD[TC]$/, ''));

/** A list cut to the kept coins, by the field naming each row's market. */
function keepRows(field: string): (body: unknown) => unknown {
  // Rows that are arrays (OKX's statistics of one coin, newest first) are cut to the latest hours.
  const cut = (rows: Record<string, unknown>[]): Record<string, unknown>[] =>
    rows.some((row) => Array.isArray(row)) ? rows.slice(0, 3) : rows.filter((row) => keptSymbol(row[field]));
  return (body) => {
    if (Array.isArray(body)) return cut(body as Record<string, unknown>[]);
    const answer = body as Record<string, unknown>;
    for (const key of ['data', 'funding_rates']) {
      if (Array.isArray(answer[key])) return { ...answer, [key]: cut(answer[key] as Record<string, unknown>[]) };
    }
    const result = answer.result as Record<string, unknown> | undefined;
    if (result && Array.isArray(result.list)) {
      return { ...answer, result: { ...result, list: cut(result.list as Record<string, unknown>[]) } };
    }
    const markets = answer.markets as Record<string, unknown> | undefined;
    if (markets) return { markets: Object.fromEntries(Object.entries(markets).filter(([k]) => keptSymbol(k))) };
    return body;
  };
}

const only = process.argv
  .find((a) => a.startsWith('--only='))
  ?.slice('--only='.length)
  .split(',');
const wanted = (file: string): boolean => only === undefined || only.includes(file);

if (wanted('binance-futures')) await record('binance-futures', (http) => new BinanceFutures({ http }));
if (wanted('bybit-account-ratio')) await record('bybit-account-ratio', (http) => new BybitAccountRatio({ http }));
if (wanted('fear-greed')) await record('fear-greed', (http) => new FearGreedIndex({ http }));
if (wanted('deribit-dvol')) await record('deribit-dvol', (http) => new DeribitVolatility({ http, clock }));
if (wanted('defillama-stablecoins')) {
  await record('defillama-stablecoins', (http) => new DefiLlamaStablecoins({ http }), trimStablecoins);
}
if (wanted('okx-market')) await record('okx-market', (http) => new OkxMarket({ http }), keepRows('instId'));
if (wanted('bybit-open-interest')) {
  await record('bybit-open-interest', (http) => new BybitOpenInterest({ http }), keepRows('symbol'));
}
if (wanted('binance-open-interest')) {
  await record('binance-open-interest', (http) => new BinanceOpenInterest({ http }), keepRows('symbol'));
}
if (wanted('bitget-market')) await record('bitget-market', (http) => new BitgetMarket({ http }), keepRows('symbol'));
if (wanted('aster-funding')) await record('aster-funding', (http) => new AsterFunding({ http }), keepRows('symbol'));
if (wanted('dydx-market')) await record('dydx-market', (http) => new DydxMarket({ http, clock }), keepRows('ticker'));
if (wanted('lighter-funding')) {
  await record('lighter-funding', (http) => new LighterFunding({ http, clock }), keepRows('symbol'));
}

const gate = process.argv.find((a) => a.startsWith('--gate='))?.slice('--gate='.length);
if (gate !== undefined) {
  const body = keepRows('name')(parsePreciseJson(readFileSync(gate, 'utf8')));
  save('gate-market', [{ request: { method: 'GET', url: GATE_CONTRACTS_URL }, response: { status: 200, body } }]);
} else if (wanted('gate-market')) {
  await record('gate-market', (http) => new GateMarket({ http, clock }), keepRows('name'));
}

const saved = process.argv.find((a) => a.startsWith('--polymarket='))?.slice('--polymarket='.length);
if (saved !== undefined) {
  const body = trimEvents(parsePreciseJson(readFileSync(saved, 'utf8')));
  save('polymarket-fed', [{ request: { method: 'GET', url: POLYMARKET_FED_URL }, response: { status: 200, body } }]);
} else if (wanted('polymarket-fed')) {
  await record('polymarket-fed', (http) => new PolymarketFed({ http, clock }), trimEvents);
}
