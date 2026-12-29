import {
  decimalFromNumber,
  perpCoin,
  type CandleSource,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { BtcSwings, IDEA_RULES, type IdeaProgress, type IdeaResult, type NewIdea } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { TradeIdeaFinder, type OpenIdea, type TradeIdeaStore } from './trade-ideas.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const H4 = 4 * HOUR;
/** The close of the candle that goes out of the range, in the fakes below. */
const BREAK = Date.UTC(2027, 0, 11, 4);

/** Up and down between 100 and 110, twelve candles each way, then the close at 112 of the break. */
function closeAt(candlesAfterBreak: number): number {
  if (candlesAfterBreak >= 0) return 112 + candlesAfterBreak;
  if (candlesAfterBreak === -1) return 110;
  const step = (((60 + candlesAfterBreak) % 24) + 24) % 24;
  return 100 + (10 * (step <= 12 ? step : 24 - step)) / 12;
}

/** Serves flat candles, but for the coins that leave a range at `BREAK`. */
class FakeCandles implements MarketCandleProvider {
  readonly id: string;
  readonly source: CandleSource;
  readonly maxCandles = 5000;
  readonly breaking = new Set<string>();
  readonly failing = new Set<string>();
  readonly asked: string[] = [];
  /** Candles that close after this are not served yet. */
  served = Number.POSITIVE_INFINITY;

  constructor(source: CandleSource) {
    this.id = source;
    this.source = source;
  }

  supports(): boolean {
    return true;
  }

  marketCandles({ market, interval, from, to }: MarketCandleRequest): Promise<readonly MarketCandle[]> {
    const coin = perpCoin(market);
    this.asked.push(`${coin} ${interval}`);
    if (this.failing.has(coin)) return Promise.reject(new Error(`no candles of ${coin}`));
    const length = interval === '4h' ? H4 : HOUR;
    const priceOf = (start: number): number =>
      this.breaking.has(coin) ? closeAt((start + length - BREAK) / length) : 100;
    const candles: MarketCandle[] = [];
    for (let start = from.getTime(); start <= to.getTime() && start + length <= this.served; start += length) {
      const [open, close] = [priceOf(start - length), priceOf(start)];
      candles.push({
        start: new Date(start),
        open: decimalFromNumber(open),
        high: decimalFromNumber(Math.max(open, close) * 1.001),
        low: decimalFromNumber(Math.min(open, close) * 0.999),
        close: decimalFromNumber(close),
        volume: decimalFromNumber(10),
      });
    }
    return Promise.resolve(candles);
  }
}

interface Kept extends OpenIdea {
  readonly key: string;
  readonly result: IdeaResult | null;
  readonly btcDay: number | null;
}

class MemoryStore implements TradeIdeaStore {
  rows: Kept[] = [];

  open(signal: string, coin: string): Promise<OpenIdea | null> {
    return Promise.resolve(this.rows.find((r) => r.key === `${signal} ${coin}` && r.result === null) ?? null);
  }

  follow(id: string, progress: IdeaProgress, result: IdeaResult | null): Promise<boolean> {
    this.rows = this.rows.map((r) => (r.id === id ? { ...r, progress, result } : r));
    return Promise.resolve(true);
  }

  add(signal: string, { plan, facts }: NewIdea, progress: IdeaProgress): Promise<boolean> {
    const key = `${signal} ${plan.coin}`;
    if (this.rows.some((r) => r.key === key && (r.result === null || r.plan.at === plan.at)))
      return Promise.resolve(false);
    this.rows.push({ id: `${key} ${plan.at}`, key, plan, progress, result: null, btcDay: facts.btcDay });
    return Promise.resolve(true);
  }
}

function setup(now: number) {
  const clock = new ManualClock(now);
  const binance = new FakeCandles('binance');
  const hyperliquid = new FakeCandles('hyperliquid');
  const store = new MemoryStore();
  const newFinder = () =>
    new TradeIdeaFinder({
      providers: [hyperliquid, binance],
      swings: () => Promise.resolve(new BtcSwings([])),
      store,
      clock,
    });
  return { clock, binance, hyperliquid, store, newFinder, finder: newFinder() };
}

const COINS = IDEA_RULES['range-break'].coins.length;

describe('the trade ideas at each closed candle', () => {
  it('reads each market once, then nothing until another candle closes', async () => {
    const { finder, clock, binance, hyperliquid } = setup(BREAK + MINUTE);
    expect(await finder.run()).toBe(0);
    // Two signals share the hours of the three large coins.
    expect([binance.asked.length, hyperliquid.asked]).toEqual([COINS, ['BTC 1h', 'ETH 1h', 'SOL 1h']]);
    clock.advance(5 * MINUTE);
    await finder.run();
    expect(binance.asked).toHaveLength(COINS);
    clock.advance(HOUR);
    await finder.run();
    expect([binance.asked.length, hyperliquid.asked.length]).toEqual([COINS, 6]);
  });

  it('tells what Bitcoin did in the day before, and does without when it cannot be read', async () => {
    const { finder, binance, store } = setup(BREAK + MINUTE);
    binance.breaking.add('BTC').add('ETH');
    await finder.run();
    // From 100 a day before to 112.
    expect(store.rows.map((r) => r.key)).toEqual(['range-break BTC', 'range-break ETH']);
    expect(store.rows[1]?.btcDay).toBeCloseTo(112 / closeAt(-6) - 1, 10);

    const blind = setup(BREAK + MINUTE);
    blind.binance.breaking.add('ETH');
    blind.binance.failing.add('BTC');
    await expect(blind.finder.run()).rejects.toThrow('no candles of BTC');
    expect(blind.store.rows).toMatchObject([{ key: 'range-break ETH', btcDay: null }]);
  });

  it('writes an idea down, and follows it to its end on the next candles', async () => {
    const { finder, clock, binance, store } = setup(BREAK + MINUTE);
    binance.breaking.add('ETH');
    expect(await finder.run()).toBe(1);
    expect(store.rows).toMatchObject([
      { key: 'range-break ETH', plan: { side: 'long', entry: 112, at: BREAK }, result: null },
    ]);
    clock.advance(H4);
    expect(await finder.run()).toBe(0);
    expect(store.rows[0]?.progress.through).toBe(BREAK + H4);
    clock.advance(4 * H4);
    expect(await finder.run()).toBe(1);
    expect(store.rows[0]?.result?.ending).toBe('target');
  });

  it('waits for a candle its source does not have yet', async () => {
    const { finder, clock, binance, store } = setup(BREAK + MINUTE);
    binance.breaking.add('ETH');
    binance.served = BREAK - 1;
    expect(await finder.run()).toBe(0);
    binance.served = Number.POSITIVE_INFINITY;
    clock.advance(5 * MINUTE);
    expect(await finder.run()).toBe(1);
    expect(store.rows).toHaveLength(1);
  });

  it('says nothing of a candle that closed long ago', async () => {
    const { finder, binance, store } = setup(BREAK + 2 * HOUR);
    binance.breaking.add('ETH');
    expect(await finder.run()).toBe(0);
    expect(store.rows).toEqual([]);
  });

  it('does not repeat itself after a restart', async () => {
    const { finder, newFinder, binance, store } = setup(BREAK + MINUTE);
    binance.breaking.add('ETH');
    await finder.run();
    expect(await newFinder().run()).toBe(0);
    expect(store.rows).toHaveLength(1);
  });

  it('goes on past a coin that fails, says so at the end, and asks for it again', async () => {
    const { finder, clock, binance, store } = setup(BREAK + MINUTE);
    binance.failing.add('BTC').add('SOL');
    binance.breaking.add('ETH').add('SOL');
    await expect(finder.run()).rejects.toThrow('no candles of BTC');
    expect(store.rows.map((r) => r.key)).toEqual(['range-break ETH']);
    binance.failing.clear();
    binance.asked.length = 0;
    clock.advance(5 * MINUTE);
    expect(await finder.run()).toBe(1);
    expect(binance.asked).toEqual(['BTC 4h', 'SOL 4h']);
  });

  it('stops asking a source that is down', async () => {
    const { finder, binance } = setup(BREAK + MINUTE);
    for (const coin of IDEA_RULES['range-break'].coins) binance.failing.add(coin);
    await expect(finder.run()).rejects.toThrow('no candles of BTC');
    expect(binance.asked).toHaveLength(3);
  });
});
