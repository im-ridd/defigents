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
import type { MarketMetricsProvider, PerpQuoteProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock } from '@defigents/providers';
import { parsePreciseJson, preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  ArchPerps,
  AsterFunding,
  AsterPerps,
  BINANCE_HISTORY_SAMPLE,
  BINANCE_LIQUIDATIONS_URL,
  BinanceFundingHistory,
  BinanceFutures,
  BinancePerpCandles,
  BinanceOpenInterest,
  BitgetMarket,
  BybitAccountRatio,
  BybitOpenInterest,
  BYBIT_PUBLIC_URL,
  CoinbasePremium,
  CoinGeckoGlobal,
  DefiLlamaDexVolume,
  DefiLlamaHacks,
  DefiLlamaStablecoinChains,
  DefiLlamaStablecoins,
  DefiLlamaTvl,
  DefiLlamaTvlChains,
  DeribitOptionsBook,
  DeribitVolatility,
  DydxMarket,
  ExtendedPerps,
  FearGreedIndex,
  GATE_CONTRACTS_URL,
  GateMarket,
  ImperialPerps,
  LighterFunding,
  LighterPerps,
  OKX_API_URL,
  OKX_PUBLIC_URL,
  OkxMarket,
  PacificaPerps,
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

/** A row with only these fields. */
const pickFields = (row: Record<string, unknown>, fields: ReadonlySet<string>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).filter(([key]) => fields.has(key)));

/** CoinGecko's global figures cut to the ones read (the answer lists every fiat currency). */
function trimGlobal(body: unknown): unknown {
  const { data } = body as { data: Record<string, unknown> };
  const usd = (value: unknown): unknown => ({ usd: (value as { usd: unknown }).usd });
  return {
    data: {
      market_cap_percentage: data.market_cap_percentage,
      total_market_cap: usd(data.total_market_cap),
      total_volume: usd(data.total_volume),
      market_cap_change_percentage_24h_usd: data.market_cap_change_percentage_24h_usd,
      updated_at: data.updated_at,
    },
  };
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

const OPTION_FIELDS = ['instrument_name', 'mark_iv', 'underlying_price', 'open_interest', 'creation_timestamp'];
const OPTION_DAYS_KEPT = { from: 7, to: 62 };
/** Strikes kept, as a share of the underlying price: the far ones weigh little. */
const OPTION_STRIKES_KEPT = { from: 0.6, to: 1.6 };
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const OPTION_NAME = /^[A-Z]+-(\d{1,2})([A-Z]{3})(\d{2})-(\d+)-/;
const within = (value: number, range: { from: number; to: number }): boolean =>
  value >= range.from && value <= range.to;
/** An option expiring in a week to two months, with a strike near the price. */
function keptOption(row: Record<string, unknown>): boolean {
  const match = OPTION_NAME.exec(String(row.instrument_name));
  if (!match) return false;
  const expiry = Date.UTC(2000 + Number(match[3]), MONTHS.indexOf(match[2] ?? ''), Number(match[1]), 8);
  const moneyness = Number(match[4]) / Number(row.underlying_price);
  return within((expiry - recordedAt) / 86_400_000, OPTION_DAYS_KEPT) && within(moneyness, OPTION_STRIKES_KEPT);
}
/** Deribit's options cut to the fields read, the next two months and the strikes near the price. */
function trimOptions(body: unknown): unknown {
  const answer = body as { result: Record<string, unknown>[] };
  const result = answer.result
    .filter(keptOption)
    .map((row) => Object.fromEntries(OPTION_FIELDS.map((k) => [k, row[k]])));
  return { ...answer, result };
}

const only = process.argv
  .find((a) => a.startsWith('--only='))
  ?.slice('--only='.length)
  .split(',');
const wanted = (file: string): boolean => only === undefined || only.includes(file);

/** The Binance history of the strategies (Agents 4-4): a fixed window of BTC, 4-hour candles and funding. */
async function recordBinanceHistory(): Promise<void> {
  const recorder = recordingFetch([]);
  const http = new HttpClient(new ProviderGate('binance-history', { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
    fetch: recorder.fetch,
    timeoutMs: 60_000,
  });
  const candles = await new BinancePerpCandles({ http }).marketCandles(BINANCE_HISTORY_SAMPLE.candles);
  const rates = await new BinanceFundingHistory({ http }).fundingHistory(BINANCE_HISTORY_SAMPLE.funding);
  console.warn(`binance-history: ${String(candles.length)} candles, ${String(rates.length)} funding hours`);
  save('binance-history', recorder.exchanges);
}

if (wanted('binance-history')) await recordBinanceHistory();
if (wanted('binance-futures')) await record('binance-futures', (http) => new BinanceFutures({ http }));
if (wanted('bybit-account-ratio')) await record('bybit-account-ratio', (http) => new BybitAccountRatio({ http }));
if (wanted('fear-greed')) await record('fear-greed', (http) => new FearGreedIndex({ http }));
if (wanted('coingecko-global')) {
  await record('coingecko-global', (http) => new CoinGeckoGlobal({ http }), trimGlobal);
}
if (wanted('deribit-dvol')) await record('deribit-dvol', (http) => new DeribitVolatility({ http, clock }));
if (wanted('defillama-stablecoins')) {
  await record('defillama-stablecoins', (http) => new DefiLlamaStablecoins({ http }), trimStablecoins);
}
/** The list of networks cut to the fields read; each network's history to its last 40 days. */
function trimStablecoinChains(body: unknown): unknown {
  if (!Array.isArray(body)) return body;
  const rows = body as Record<string, unknown>[];
  const usd = (r: Record<string, unknown>): number =>
    Object.values(r.totalCirculatingUSD as Record<string, unknown>).reduce<number>((sum, v) => sum + Number(v), 0);
  if (rows.some((r) => 'name' in r)) {
    // The largest dozen networks are enough to pick the eight read.
    return rows
      .toSorted((a, b) => usd(b) - usd(a))
      .slice(0, 12)
      .map((r) => ({ name: r.name, totalCirculatingUSD: r.totalCirculatingUSD }));
  }
  return trimStablecoins(body);
}
if (wanted('defillama-stablecoin-chains')) {
  await record(
    'defillama-stablecoin-chains',
    (http) => new DefiLlamaStablecoinChains({ http, clock }),
    trimStablecoinChains,
  );
}
/** The networks cut to the largest dozen; a history to its last 40 days. */
function trimTvl(body: unknown): unknown {
  const rows = body as Record<string, unknown>[];
  if (!rows.some((r) => 'name' in r)) return rows.slice(-STABLECOIN_DAYS_KEPT);
  return rows
    .toSorted((a, b) => Number(b.tvl) - Number(a.tvl))
    .slice(0, 12)
    .map((r) => ({ name: r.name, tvl: r.tvl }));
}
if (wanted('defillama-tvl')) await record('defillama-tvl', (http) => new DefiLlamaTvl({ http }), trimTvl);
if (wanted('defillama-tvl-chains')) {
  await record('defillama-tvl-chains', (http) => new DefiLlamaTvlChains({ http, clock }), trimTvl);
}

const DEX_FIELDS = new Set('name category parentProtocol linkedProtocols total24h total7d total14dto7d'.split(' '));
/** The 40 most traded of DefiLlama's DEX list, whatever they are, with the fields read. */
function trimDexs(body: unknown): unknown {
  const { protocols } = body as { protocols: Record<string, unknown>[] };
  return {
    protocols: protocols
      .toSorted((a, b) => Number(b.total24h ?? 0) - Number(a.total24h ?? 0))
      .slice(0, 40)
      .map((p) => pickFields(p, DEX_FIELDS)),
  };
}
if (wanted('defillama-dex-volume')) {
  await record('defillama-dex-volume', (http) => new DefiLlamaDexVolume({ http, clock }), trimDexs);
}

/** The hacks of the last 70 days, with the fields read. */
function trimHacks(body: unknown): unknown {
  const since = recordedAt / 1000 - 70 * 86_400;
  return (body as Record<string, unknown>[])
    .filter((h) => Number(h.date) > since)
    .map((h) => pickFields(h, new Set(['date', 'name', 'amount'])));
}
if (wanted('defillama-hacks')) {
  await record('defillama-hacks', (http) => new DefiLlamaHacks({ http, clock }), trimHacks);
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
/** The markets kept of a perp venue: the majors, one counted by the thousand, one Extended delisted, one it only quotes on request. */
const keptPerp = (row: Record<string, unknown>): boolean => {
  const name = row.symbol ?? row.name;
  return keptSymbol(name) || (typeof name === 'string' && /^(?:INIT|WLFI)/.test(name));
};
/** The fields read of a market, and the ones that say what kind it is. */
const PERP_FIELDS = new Set(
  (
    'symbol name type status isRfq marketStats next_funding funding mark volume_24h market_id market_type is_frozen ' +
    'mark_price daily_quote_token_volume exchange rate markPrice lastFundingRate time fundingIntervalHours quoteVolume'
  ).split(' '),
);
const PERP_STATS = new Set(['markPrice', 'fundingRate', 'dailyVolume']);

/** Candles or trades of one market: kept as they are. */
function isTape(body: unknown): boolean {
  const { data, c } = body as { data?: unknown; c?: unknown };
  const rows = [body, data, c].find((candidate) => Array.isArray(candidate));
  const first = (rows as unknown[] | undefined)?.[0];
  return Array.isArray(first) || (typeof first === 'object' && first !== null && ('T' in first || 't' in first));
}

function trimPerps(body: unknown): unknown {
  const market = (row: Record<string, unknown>): Record<string, unknown> => {
    const kept = pickFields(row, PERP_FIELDS);
    const stats = row.marketStats as Record<string, unknown> | undefined;
    return stats === undefined ? kept : { ...kept, marketStats: pickFields(stats, PERP_STATS) };
  };
  const cut = (rows: unknown): unknown => (rows as Record<string, unknown>[]).filter(keptPerp).map(market);
  if (isTape(body)) return body;
  if (Array.isArray(body)) return cut(body);
  const answer = body as Record<string, unknown>;
  for (const key of ['data', 'order_book_details', 'funding_rates', 'symbols']) {
    if (Array.isArray(answer[key])) {
      return { ...pickFields(answer, new Set(['success', 'status', 'code'])), [key]: cut(answer[key]) };
    }
  }
  return trimBook(answer);
}

/** A book cut to its first 20 prices, without the owners of the orders. */
function trimBook(answer: Record<string, unknown>): unknown {
  const order = (row: unknown): unknown =>
    Array.isArray(row)
      ? row
      : pickFields(row as Record<string, unknown>, new Set(['price', 'remaining_base_amount', 'qty', 'p', 'a']));
  const side = (rows: unknown): unknown => (rows as unknown[]).slice(0, 20).map(order);
  const data = answer.data as Record<string, unknown> | undefined;
  if (data === undefined) return { bids: side(answer.bids), asks: side(answer.asks) };
  if (Array.isArray(data.l)) return { ...answer, data: { ...data, l: data.l.map(side) } };
  return { ...answer, data: { ...data, bid: side(data.bid), ask: side(data.ask) } };
}

const ARCH_FIELDS = new Set(
  (
    'market symbol lots_per_unit marked mark_price bid ask funding_rate_ppm_per_hour taker_fee_ppm volume_24h split ' +
    'max_lots age_ms valid_for_ms model'
  ).split(' '),
);

/** Arch's answers: the markets of the coins kept, the maker's curve, the trades with only what is read. */
function trimArch(body: unknown): unknown {
  if (Array.isArray(body))
    return (body as Record<string, unknown>[]).filter(keptPerp).map((m) => pickFields(m, ARCH_FIELDS));
  const { trades, ...answer } = body as Record<string, unknown> & { readonly trades?: Record<string, unknown>[] };
  const kept = pickFields(answer, ARCH_FIELDS);
  return trades === undefined
    ? kept
    : { ...kept, trades: trades.map((t) => pickFields(t, new Set(['time_ms', 'price', 'side']))) };
}

const IMPERIAL_FIELDS = new Set(
  (
    'symbol reduceOnly markPrice imperialFundingRate1hPct fundingRate1hPct dailyQuoteTokenVolume volume24hUsd openInterest price size ' +
    'venueReachable halt'
  ).split(' '),
);

/** Imperial's answers: the markets kept, with one nobody holds and one only to close; a book of 20 prices a side. */
function trimImperial(body: unknown): unknown {
  const cut = (row: Record<string, unknown>): Record<string, unknown> => pickFields(row, IMPERIAL_FIELDS);
  if (Array.isArray(body)) {
    const rows = body as Record<string, unknown>[];
    const unheld = rows.find((r) => r.imperialFundingRate1hPct === null && r.reduceOnly === false);
    const closing = rows.find((r) => r.reduceOnly === true);
    return rows.filter((r) => keptPerp(r) || r === unheld || r === closing).map(cut);
  }
  const { bids, asks, ...answer } = body as Record<'bids' | 'asks', Record<string, unknown>[]>;
  return { ...cut(answer), bids: bids.slice(0, 20).map(cut), asks: asks.slice(0, 20).map(cut) };
}

/** A perp venue's public quotes and the book of SOL (ADR 0045). */
async function recordPerps(
  file: string,
  create: (http: HttpClient) => PerpQuoteProvider,
  trimTo: (body: unknown) => unknown = trimPerps,
): Promise<void> {
  const recorder = recordingFetch([]);
  const http = new HttpClient(new ProviderGate(file, { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
    fetch: recorder.fetch,
    timeoutMs: 60_000,
  });
  const perps = create(http);
  const quotes = await perps.quotes();
  await perps.book('SOL');
  const from = Math.floor(Date.now() / 60_000) * 60_000 - 3_600_000;
  await perps.tape('SOL', from, 60);
  console.warn(`${file}: ${String(quotes.length)} quotes, trades from ${String(from)}`);
  save(
    file,
    recorder.exchanges.map((e) => ({ ...e, response: { ...e.response, body: trimTo(e.response.body) } })),
  );
}

const PERP_VENUES: Readonly<Record<string, (http: HttpClient) => PerpQuoteProvider>> = {
  'pacifica-perps': (http) => new PacificaPerps({ http }),
  'extended-perps': (http) => new ExtendedPerps({ http }),
  'lighter-perps': (http) => new LighterPerps({ http }),
  'aster-perps': (http) => new AsterPerps({ http }),
};
for (const [file, create] of Object.entries(PERP_VENUES)) if (wanted(file)) await recordPerps(file, create);
if (wanted('arch-perps')) await recordPerps('arch-perps', (http) => new ArchPerps({ http }), trimArch);
if (wanted('imperial-perps')) {
  await recordPerps('imperial-perps', (http) => new ImperialPerps({ http }), trimImperial);
}
if (wanted('coinbase-premium')) await record('coinbase-premium', (http) => new CoinbasePremium({ http }));
if (wanted('deribit-options')) {
  await record('deribit-options', (http) => new DeribitOptionsBook({ http }), trimOptions);
}

// The list of OKX's swaps, for the sizes of their contracts in the liquidation stream (SM-2h).
if (wanted('okx-instruments')) {
  const url = `${OKX_API_URL}/public/instruments?instType=SWAP`;
  const body = keepRows('instId')(await (await fetch(url)).json());
  save('okx-instruments', [{ request: { method: 'GET', url }, response: { status: 200, body } }]);
}

/**
 * The liquidation streams (SM-2h): the first messages about the kept coins, up to six per venue or
 * nine minutes. Only with `--only=liquidation-messages`, since it waits for the market.
 */
async function recordLiquidationMessages(): Promise<void> {
  const kept: Record<string, string[]> = { binance: [], bybit: [], okx: [] };
  const coins = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'HYPE', '1000PEPE'];
  const open = (venue: string, url: string, subscribe?: string): WebSocket => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      if (subscribe !== undefined) ws.send(subscribe);
    });
    ws.addEventListener('message', (event) => {
      const text = String(event.data);
      const list = kept[venue] ?? [];
      const symbol = /"(?:s|instId)":"([A-Z0-9_-]+)"/.exec(text)?.[1];
      const isAnswer = text.startsWith('{"success"') || text.startsWith('{"event"');
      if (list.length < 7 && (isAnswer ? list.length === 0 : keptSymbol(symbol))) list.push(text);
    });
    return ws;
  };
  const sockets = [
    open('binance', BINANCE_LIQUIDATIONS_URL),
    open(
      'bybit',
      BYBIT_PUBLIC_URL,
      JSON.stringify({ op: 'subscribe', args: coins.map((c) => `allLiquidation.${c}USDT`) }),
    ),
    open(
      'okx',
      OKX_PUBLIC_URL,
      JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] }),
    ),
  ];
  const ping = setInterval(() => {
    sockets[1]?.send(JSON.stringify({ op: 'ping' }));
    sockets[2]?.send('ping');
  }, 20_000);
  const deadline = Date.now() + 9 * 60_000;
  while (Date.now() < deadline && Object.values(kept).some((list) => list.length < 6)) {
    await clock.sleep(5000);
  }
  clearInterval(ping);
  for (const ws of sockets) ws.close();
  const data = { recordedAt: new Date(recordedAt).toISOString(), ...kept };
  writeFileSync(
    resolve(dir, 'liquidation-messages.json'),
    `${JSON.stringify(data, null, 2)}
`,
  );
  console.warn('saved fixtures/liquidation-messages.json');
}
if (only?.includes('liquidation-messages')) await recordLiquidationMessages();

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
