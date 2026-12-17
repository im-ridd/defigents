import {
  decimal,
  type AssetId,
  type DecimalString,
  type FundingHistoryProvider,
  type FundingRate,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import {
  bindStrategy,
  catalogStrategy,
  HYPERLIQUID_BASE_COSTS,
  parseBotParams,
  type BacktestCandle,
} from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { BotEvent, BotStore, BotWrite, StoredBot } from '../src/bots/bot-store.ts';
import { BotMarketData, type CandleHistory } from '../src/bots/market-data.ts';
import { WalletBots } from '../src/bots/wallet-bots.ts';
import type { Mark } from '../src/market.ts';
import type { WalletRef } from '../src/store.ts';
import { BTC, BTC_PERP, REF } from './fakes.ts';

const HOUR = 3_600_000;
const BAR = 4 * HOUR;
const T0 = Date.UTC(2026, 6, 1);
const SETTLE = 2000;
const BOT_ID = '33333333-3333-4333-8333-333333333333';

/** A long rise, a dip, then a rise again: the averages cross back up during the second rise. */
function closeAt(i: number): number {
  if (i < 300) return 100 + i * 0.3;
  if (i < 320) return 190 - (i - 300) * 0.8;
  return 174 + (i - 320) * 0.9;
}

function bar(i: number): BacktestCandle {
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

const PARAMS = { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' };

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
      account,
    });
    state = step.state;
    if (step.intents.some((intent) => intent.kind === 'open')) return i;
  }
  throw new Error('no entry in the series');
}

const ENTRY = entryBar();
/** The close of the entry's bar: the live price right after it. */
const ENTRY_PRICE = closeAt(ENTRY).toFixed(2);
/** When the entry's bar closes. */
const ENTRY_CLOSE = T0 + (ENTRY + 1) * BAR;

class Clock {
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
  readonly venue = 'hyperliquid';
  readonly maxHours = 500;
  readonly clock: Clock;
  constructor(clock: Clock) {
    this.clock = clock;
  }
  supports(): boolean {
    return true;
  }
  fundingHistory(request: { from: Date; to: Date }): Promise<readonly FundingRate[]> {
    const out: FundingRate[] = [];
    for (let t = request.from.getTime(); t <= request.to.getTime() && t + HOUR <= this.clock.now; t += HOUR) {
      out.push({ at: new Date(t), rate: decimal('0.0001') });
    }
    return Promise.resolve(out);
  }
}

class FakeBotStore implements BotStore {
  readonly rows = new Map<string, StoredBot>();
  readonly writes: BotWrite[] = [];
  readonly stops: { id: string; reason: string }[] = [];

  bots(ref: WalletRef): Promise<StoredBot[]> {
    expect(ref).toEqual(REF);
    return Promise.resolve([...this.rows.values()].filter((r) => r.status !== 'stopped' || hasPosition(r.state)));
  }

  save(_ref: WalletRef, botId: string, write: BotWrite): Promise<void> {
    this.writes.push(structuredClone(write));
    const row = this.rows.get(botId);
    if (row) this.rows.set(botId, { ...row, state: structuredClone(write.state) });
    return Promise.resolve();
  }

  stop(_ref: WalletRef, botId: string, reason: string): Promise<void> {
    this.stops.push({ id: botId, reason });
    const row = this.rows.get(botId);
    if (row) this.rows.set(botId, { ...row, status: 'stopped' });
    return Promise.resolve();
  }

  events(): BotEvent[] {
    return this.writes.flatMap((w) => w.events);
  }
}

function hasPosition(state: unknown): boolean {
  const book = (state as { book?: { ledger?: { position?: unknown } } } | null)?.book;
  return book?.ledger?.position !== null && book?.ledger?.position !== undefined;
}

interface World {
  readonly clock: Clock;
  readonly store: FakeBotStore;
  readonly marks: Map<AssetId, Mark>;
  readonly data: BotMarketData;
  readonly bots: WalletBots;
}

function world(options: { store?: FakeBotStore; clock?: Clock; createdAt?: number; params?: unknown } = {}): World {
  const clock = options.clock ?? new Clock();
  const store = options.store ?? new FakeBotStore();
  if (!store.rows.has(BOT_ID)) {
    store.rows.set(BOT_ID, {
      id: BOT_ID,
      strategy: 'trend-following',
      version: 1,
      market: BTC,
      params: options.params ?? PARAMS,
      mode: 'paper',
      status: 'running',
      state: null,
      createdAt: new Date(options.createdAt ?? ENTRY_CLOSE - BAR),
    });
  }
  const marks = new Map<AssetId, Mark>();
  const data = new BotMarketData({
    history: new FakeHistory(ENTRY - 3),
    venue: new FakeVenue(clock),
    funding: new FakeFunding(clock),
    now: () => clock.now,
  });
  const bots = new WalletBots(
    {
      store,
      data,
      instrumentOf: (market) => Promise.resolve(market === BTC ? BTC_PERP : undefined),
      mark: (market) => marks.get(market) ?? null,
      costs: HYPERLIQUID_BASE_COSTS,
      engine: { priceBandBps: 500, maxDataAgeMs: 15_000 },
      now: () => clock.now,
    },
    REF,
  );
  return { clock, store, marks, data, bots };
}

/** Moves to `at`, with the live price there, and runs a round (after the candles were read). */
async function roundAt(w: World, at: number, price: string): Promise<void> {
  w.clock.now = at;
  w.marks.set(BTC, { price: decimal(price), at: new Date(at) });
  await w.data.poll();
  await w.bots.run();
}

const kinds = (store: FakeBotStore): string[] => store.events().map((e) => e.kind);

describe('paper bots in the engine (Agents 4-6)', () => {
  it('warms up on the stored candles without acting, then opens at the live price when its bar closes', async () => {
    expect(ENTRY).toBeGreaterThan(306);
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    expect(kinds(w.store)).toEqual([]);
    expect(w.store.writes.length).toBeGreaterThan(0);
    // The first equity point is the budget.
    expect(w.store.writes.find((x) => x.equity !== null)?.equity?.equity).toBe('1000');

    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['opened']);
    const opened = w.store.events()[0];
    expect(opened?.details).toMatchObject({ side: 'long' });
    // The fill: the live price and half the spread (2 bps), plus the impact on the candle's range.
    expect(Number(opened?.details.price)).toBeGreaterThan(Number(ENTRY_PRICE));
    expect(Number(opened?.details.price)).toBeLessThan(Number(ENTRY_PRICE) * 1.001);
  });

  it('closes on its stop when the live price falls through it, and records the trade', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    const stop = Number(w.store.events()[0]?.details.stop);
    await roundAt(w, ENTRY_CLOSE + SETTLE + 60_000, String(stop - 1));
    expect(kinds(w.store)).toEqual(['opened', 'closed']);
    const trades = w.store.writes.flatMap((x) => x.trades);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ side: 'long', reason: 'stop' });
    expect(Number(trades[0]?.net)).toBeLessThan(0);
  });

  it('pays the funding of each hour the position is held, once the venue published the rate', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    await roundAt(w, ENTRY_CLOSE + HOUR + SETTLE, ENTRY_PRICE);
    await roundAt(w, ENTRY_CLOSE + 2 * HOUR + SETTLE, ENTRY_PRICE);
    const state = w.store.rows.get(BOT_ID)?.state as { book: { ledger: { funding: string } } };
    expect(Number(state.book.ledger.funding)).toBeGreaterThan(0);
  });

  it('resumes after a restart from its saved state, and checks the candles it missed for its exits', async () => {
    const first = world();
    await roundAt(first, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(first, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    const stop = Number(first.store.events()[0]?.details.stop);
    expect(stop).toBeGreaterThan(0);

    // Down for two bars; the candle after the entry fell through the stop meanwhile.
    const again = world({ store: first.store });
    const original = bar(ENTRY + 1);
    const crash = { ...original, low: decimal((stop - 5).toFixed(2)) };
    (again.data as unknown as { candlesAfter: unknown }).candlesAfter = wrap(again.data, ENTRY + 1, crash);
    await roundAt(again, ENTRY_CLOSE + 2 * BAR + SETTLE, String(closeAt(ENTRY + 2)));
    const closed = first.store.events().filter((e) => e.kind === 'closed');
    expect(closed).toHaveLength(1);
    // At the stop, less the stop's slippage: not at the candle's low.
    expect(closed[0]?.details).toMatchObject({ reason: 'stop' });
    const exit = Number(closed[0]?.details.exitPrice);
    expect(exit).toBeLessThan(stop);
    expect(exit).toBeGreaterThan(stop * 0.995);
  });

  it('refuses an entry when the live price is stale', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    w.clock.now = ENTRY_CLOSE + SETTLE;
    w.marks.set(BTC, { price: decimal(ENTRY_PRICE), at: new Date(ENTRY_CLOSE - 60_000) });
    await w.data.poll();
    await w.bots.run();
    expect(kinds(w.store)).toEqual(['refused']);
    expect(w.store.events()[0]?.message).toContain('out of date');
  });

  it('does not place an entry it decided too long ago, and says so', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + 11 * 60_000, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['missed']);
  });

  it('closes the position of a stopped paper bot at the live price', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    const row = w.store.rows.get(BOT_ID);
    if (!row) throw new Error('no bot');
    w.store.rows.set(BOT_ID, { ...row, status: 'stopped' });
    w.bots.reloadSoon();
    await roundAt(w, ENTRY_CLOSE + SETTLE + 5000, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['opened', 'closed']);
    expect(w.store.events()[1]?.details).toMatchObject({ reason: 'stopped' });
    // Flat and stopped: no longer read.
    await expect(w.store.bots(REF)).resolves.toEqual([]);
  });

  it('stops a bot whose parameters are no longer valid, with the reason', async () => {
    const w = world({ params: { ...PARAMS, market: 'DOGE' } });
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(w.store.stops).toHaveLength(1);
    expect(w.store.stops[0]?.reason).toMatch(/^The bot cannot run: /);
  });
});

/** The market data with one candle replaced (a crash the engine did not see live). */
function wrap(data: BotMarketData, index: number, replacement: BacktestCandle) {
  const original = data.candlesAfter.bind(data);
  return (market: AssetId, interval: '4h', after: number | null) =>
    original(market, interval, after).map((c) => (c.start.getTime() === T0 + index * BAR ? replacement : c));
}
