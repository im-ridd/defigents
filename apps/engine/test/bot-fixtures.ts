import {
  decimal,
  HYPERLIQUID_VENUE,
  perpAssetId,
  type AssetId,
  type ChainId,
  type DecimalString,
  type FundingHistoryProvider,
  type FundingRate,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
  type TradingVenue,
} from '@defigents/core';
import {
  bindStrategy,
  catalogStrategy,
  parseBotParams,
  venueCosts,
  type BacktestCandle,
  type CostModel,
} from '@defigents/strategies';
import { expect } from 'vitest';
import type {
  BotAlertAsk,
  BotEvent,
  BotMode,
  BotNotice,
  PaperNotice,
  BotStore,
  BotWrite,
  LiveData,
  StoredBot,
} from '../src/bots/bot-store.ts';
import { BotMarketData, type CandleHistory } from '../src/bots/market-data.ts';
import { WalletBots } from '../src/bots/wallet-bots.ts';
import type { Mark } from '../src/market.ts';
import type { WalletRef } from '../src/store.ts';
import { BTC, BTC_PERP, MemoryStore, REF } from './fakes.ts';

/**
 * The bots' test world (Agents 4-6, 4-7): a 4-hour series whose averages cross up at `ENTRY`, the
 * stored history a little behind, the venue's candles and funding on a clock, a store in memory.
 */

export const HOUR = 3_600_000;
export const BAR = 4 * HOUR;
export const T0 = Date.UTC(2026, 6, 1);
export const SETTLE = 2000;
export const BOT_ID = '33333333-3333-4333-8333-333333333333';

/** A long rise, a dip, then a rise again: the averages cross back up during the second rise. */
export function closeAt(i: number): number {
  if (i < 300) return 100 + i * 0.3;
  if (i < 320) return 190 - (i - 300) * 0.8;
  return 174 + (i - 320) * 0.9;
}

export function bar(i: number): BacktestCandle {
  const close = closeAt(i);
  const open = i === 0 ? close : closeAt(i - 1);
  const text = (n: number): DecimalString => decimal(n.toFixed(2));
  return {
    start: new Date(T0 + i * BAR),
    open: text(open),
    high: text(Math.max(open, close) + 0.5),
    low: text(Math.min(open, close) - 0.5),
    close: text(close),
    volume: decimal('1000'),
    source: 'hyperliquid',
  };
}

export const PARAMS = { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' };

/** The first bar whose close the strategy opens at, stepping from bar 0 as the engine will. */
function entryBar(): number {
  const compiled = catalogStrategy('trend-following', 1);
  const params = parseBotParams(compiled.definition, PARAMS);
  const strategy = bindStrategy(compiled, { params, instrument: BTC_PERP, bot: null });
  let state = strategy.init();
  const account = {
    position: decimal('0'),
    equity: decimal('1000'),
    resultToday: decimal('0'),
    resultTotal: decimal('0'),
  };
  for (let i = 0; i < 500; i += 1) {
    const c = bar(i);
    const step = strategy.step(state, {
      kind: 'bar',
      bar: { time: c.start.getTime(), open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: 1000 },
      regimes: { market: null, btc: null },
      btcSwings: null,
      account,
    });
    state = step.state;
    if (step.intents.some((intent) => intent.kind === 'open')) return i;
  }
  throw new Error('no entry in the series');
}

export const ENTRY = entryBar();
/** The close of the entry's bar: the live price right after it. */
export const ENTRY_PRICE = closeAt(ENTRY).toFixed(2);
/** When the entry's bar closes. */
export const ENTRY_CLOSE = T0 + (ENTRY + 1) * BAR;

export class Clock {
  now = 0;
}

class FakeHistory implements CandleHistory {
  /** Candles stored up to this index (the worker is a little behind). */
  readonly upTo: number;
  constructor(upTo: number) {
    this.upTo = upTo;
  }

  candles(_market: AssetId, interval: string, from: Date, to: Date): Promise<BacktestCandle[]> {
    if (interval !== '4h') return Promise.resolve([]);
    const out: BacktestCandle[] = [];
    for (let i = 0; i <= this.upTo; i += 1) {
      const c = bar(i);
      if (c.start >= from && c.start <= to) out.push(c);
    }
    return Promise.resolve(out);
  }
}

class FakeVenue implements MarketCandleProvider {
  readonly id = 'fake-candles';
  readonly source = 'hyperliquid';
  readonly maxCandles = 5000;
  readonly clock: Clock;
  constructor(clock: Clock) {
    this.clock = clock;
  }
  supports(): boolean {
    return true;
  }
  marketCandles(request: MarketCandleRequest): Promise<readonly MarketCandle[]> {
    if (request.interval !== '4h') return Promise.resolve([]);
    const out: MarketCandle[] = [];
    for (let t = Math.max(request.from.getTime(), T0); t <= request.to.getTime() && t < this.clock.now; t += BAR) {
      out.push(bar((t - T0) / BAR));
    }
    return Promise.resolve(out);
  }
}

class FakeFunding implements FundingHistoryProvider {
  readonly id = 'fake-funding';
  readonly maxHours = 500;
  readonly clock: Clock;
  readonly venue: string;
  readonly #market: AssetId;
  constructor(clock: Clock, venue: TradingVenue) {
    this.clock = clock;
    this.venue = venue.slug;
    this.#market = perpAssetId(venue.venue, 'BTC');
  }
  supports(market: AssetId): boolean {
    return market === this.#market;
  }
  fundingHistory(request: { from: Date; to: Date }): Promise<readonly FundingRate[]> {
    const out: FundingRate[] = [];
    for (let t = request.from.getTime(); t <= request.to.getTime() && t + HOUR <= this.clock.now; t += HOUR) {
      out.push({ at: new Date(t), rate: decimal('0.0001') });
    }
    return Promise.resolve(out);
  }
}

export class FakeBotStore implements BotStore {
  readonly rows = new Map<string, StoredBot>();
  readonly writes: BotWrite[] = [];
  readonly stops: { id: string; reason: string; alert: BotNotice | PaperNotice | null }[] = [];

  bots(ref: WalletRef, venue: ChainId): Promise<StoredBot[]> {
    expect(ref).toEqual(REF);
    const own = [...this.rows.values()].filter((r) => r.market.startsWith(`${venue}/`));
    return Promise.resolve(own.filter((r) => r.status !== 'stopped' || stillStopping(r)));
  }

  save(_ref: WalletRef, botId: string, write: BotWrite): Promise<void> {
    this.writes.push(structuredClone(write));
    const row = this.rows.get(botId);
    if (row) this.rows.set(botId, { ...row, state: structuredClone(write.state) });
    return Promise.resolve();
  }

  stop(_ref: WalletRef, botId: string, reason: string, alert: BotNotice | PaperNotice | null): Promise<void> {
    this.stops.push({ id: botId, reason, alert });
    const row = this.rows.get(botId);
    if (row) this.rows.set(botId, { ...row, status: 'stopped' });
    return Promise.resolve();
  }

  readonly pauses: { id: string; reason: string; alert: BotNotice | null }[] = [];
  readonly alerts: BotAlertAsk[] = [];
  live: LiveData = { fills: [], funding: [], orders: new Map(), mandate: null };

  pause(_ref: WalletRef, botId: string, reason: string, alert: BotNotice | null): Promise<void> {
    const row = this.rows.get(botId);
    if (row?.status !== 'running') return Promise.resolve();
    this.pauses.push({ id: botId, reason, alert });
    this.rows.set(botId, { ...row, status: 'paused' });
    return Promise.resolve();
  }

  /** The database refuses to write the retirement. */
  down = false;
  readonly retirements: { id: string; message: string; alert: BotNotice | PaperNotice }[] = [];

  retired(_ref: WalletRef, botId: string, message: string, alert: BotNotice | PaperNotice): Promise<void> {
    if (this.down) return Promise.reject(new Error('database gone'));
    this.retirements.push({ id: botId, message, alert });
    const row = this.rows.get(botId);
    if (row) this.rows.set(botId, { ...row, retiredUntold: false });
    return Promise.resolve();
  }

  alert(_ref: WalletRef, ask: BotAlertAsk): Promise<void> {
    this.alerts.push(ask);
    return Promise.resolve();
  }

  liveData(): Promise<LiveData> {
    return Promise.resolve(this.live);
  }

  /** What the members were told of what was saved. */
  news(): BotAlertAsk['notice'][] {
    return this.writes.flatMap((w) => w.news.map((ask) => ask.notice));
  }

  events(): BotEvent[] {
    return this.writes.flatMap((w) => w.events);
  }
}

function stillStopping(row: StoredBot): boolean {
  if (row.mode === 'paper') return hasPosition(row.state);
  return (row.state as { finished?: boolean } | null)?.finished !== true;
}

function hasPosition(state: unknown): boolean {
  const book = (state as { book?: { ledger?: { position?: unknown } } } | null)?.book;
  return book?.ledger?.position !== null && book?.ledger?.position !== undefined;
}

export interface World {
  readonly clock: Clock;
  /** Where the bot trades; its candles are Hyperliquid's whatever this is. */
  readonly venue: TradingVenue;
  readonly store: FakeBotStore;
  readonly marks: Map<AssetId, Mark>;
  readonly data: BotMarketData;
  readonly bots: WalletBots;
  /** The engine's orders, positions and wallet (a live bot's). */
  readonly orders: MemoryStore;
}

function costsOn(venue: TradingVenue['venue']): CostModel {
  const costs = venueCosts(venue);
  if (costs === undefined) throw new Error(`no costs for ${venue}`);
  return costs;
}

export function world(
  options: {
    store?: FakeBotStore;
    clock?: Clock;
    createdAt?: number;
    params?: unknown;
    mode?: BotMode;
    venue?: TradingVenue;
  } = {},
): World {
  const clock = options.clock ?? new Clock();
  const store = options.store ?? new FakeBotStore();
  const venue = options.venue ?? HYPERLIQUID_VENUE;
  const instrument = { ...BTC_PERP, venue: venue.venue, market: perpAssetId(venue.venue, 'BTC') };
  if (!store.rows.has(BOT_ID)) {
    store.rows.set(BOT_ID, {
      id: BOT_ID,
      strategy: 'trend-following',
      version: 1,
      market: instrument.market,
      params: options.params ?? PARAMS,
      mode: options.mode ?? 'paper',
      status: 'running',
      closeOnStop: false,
      state: null,
      createdAt: new Date(options.createdAt ?? ENTRY_CLOSE - BAR),
      retiredUntold: false,
    });
  }
  const marks = new Map<AssetId, Mark>();
  const data = new BotMarketData({
    history: new FakeHistory(ENTRY - 3),
    venue: new FakeVenue(clock),
    funding: [new FakeFunding(clock, venue)],
    now: () => clock.now,
  });
  const orders = new MemoryStore();
  const bots = new WalletBots(
    {
      store,
      data,
      venue,
      instrumentOf: (market) => Promise.resolve(market === instrument.market ? instrument : undefined),
      mark: (market) => marks.get(market) ?? null,
      costs: costsOn(venue.venue),
      engine: { priceBandBps: 500, maxDataAgeMs: 15_000 },
      platform: { maxOrderNotional: decimal('500'), maxMarketExposure: decimal('2000'), maxLeverage: 20 },
      orders,
      scope: { venue: venue.venue, network: 'mainnet' },
      now: () => clock.now,
    },
    REF,
  );
  return { clock, venue, store, marks, data, bots, orders };
}

/**
 * Moves to `at`, with the live price there (`signal`: Hyperliquid's, when the bot trades elsewhere),
 * and runs a round (after the candles were read).
 */
export async function roundAt(w: World, at: number, price: string, signal = price): Promise<void> {
  w.clock.now = at;
  w.marks.set(BTC, { price: decimal(signal), at: new Date(at) });
  w.marks.set(perpAssetId(w.venue.venue, 'BTC'), { price: decimal(price), at: new Date(at) });
  await w.data.poll();
  await w.bots.run();
}

export const kinds = (store: FakeBotStore): string[] => store.events().map((e) => e.kind);
