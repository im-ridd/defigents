import { decimal, type PerpBook, type PerpMinute, type PerpQuote } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { CoinBasket, newCoinBasket, stopPriceOf, type BasketReading, type CoinBasketState } from './basket.ts';
import { COIN_BASKET, parseCoinBasketConfig } from './config.ts';
import type { BasketEvent } from './held.ts';
import type { ScoredCoin } from './ranking.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 11, 28);
/** A few minutes past midnight, when the first review is made. */
const NOW = MONDAY + 5 * 60_000;
const CONFIG = parseCoinBasketConfig({ kind: COIN_BASKET, capital: '1000' });

/** Fifteen coins, C00 with the lowest funding and C14 with the highest: five on each side at 80 USDC. */
const NAMES = Array.from({ length: 15 }, (_, i) => `C${String(i).padStart(2, '0')}`);
const scored = (names: readonly string[] = NAMES): ScoredCoin[] =>
  names.map((coin, i) => ({ coin, volume: 1e7, volatility: 0.05, funding: decimal((i * 0.001).toFixed(3)) }));
const reading = (monday = MONDAY, coins = scored(), unread: string[] = []): BasketReading => ({
  monday,
  coins,
  unread,
});

const quotesAt = (prices: Readonly<Record<string, number>> = {}, funding = '0'): Map<string, PerpQuote> =>
  new Map(
    NAMES.map((coin) => [
      coin,
      {
        venue: 'hyperliquid',
        coin,
        mark: decimal(String(prices[coin] ?? 100)),
        funding: decimal(funding),
        volume24h: decimal('10000000'),
      },
    ]),
  );
/** A book `away` from the price on each side, deep enough for anything unless told otherwise. */
const bookAt = (price: number, away = 0, size = 1000): PerpBook => ({
  bids: [{ price: decimal((price * (1 - away)).toFixed(6)), size: decimal(String(size)) }],
  asks: [{ price: decimal((price * (1 + away)).toFixed(6)), size: decimal(String(size)) }],
});
const minute = (start: number, low: number, high: number, close: number): PerpMinute => ({
  start,
  low: decimal(String(low)),
  high: decimal(String(high)),
  close: decimal(String(close)),
});

interface Market {
  readonly prices?: Readonly<Record<string, number>>;
  readonly away?: number;
  readonly thin?: readonly string[];
}

/** A whole review, as the worker makes it: what leaves first, then the rest at the books' prices. */
function makeReview(basket: CoinBasket, read: BasketReading, now: number, market: Market = {}): BasketEvent[] {
  const { prices = {}, away = 0, thin = [] } = market;
  const book = (coin: string): PerpBook => bookAt(prices[coin] ?? 100, away, thin.includes(coin) ? 0.001 : 1000);
  const quotes = quotesAt(prices);
  basket.follow(quotes, now);
  const targets = basket.review(read, quotes, now);
  const events = basket.leaving().map((p) => basket.leave(p, book(p.coin)));
  events.push(...targets.flatMap((t) => basket.trade(t, book(t.coin), now)));
  return [...events, basket.reviewed(events)];
}

function setup(startedAt = MONDAY - DAY) {
  const state = newCoinBasket(CONFIG, startedAt);
  const basket = new CoinBasket(state, CONFIG);
  /** The next step, on the state as it comes back from the database. */
  const next = (): { basket: CoinBasket; state: CoinBasketState } => {
    const saved = JSON.parse(JSON.stringify(state)) as CoinBasketState;
    return { basket: new CoinBasket(saved, CONFIG), state: saved };
  };
  return { state, basket, next };
}

const kinds = (events: readonly BasketEvent[]): string[] => events.map((e) => e.kind);
const held = (basket: CoinBasket): string[] =>
  basket.account.positions.map((p) => `${p.coin} ${p.side}`).toSorted((a, b) => a.localeCompare(b));

describe('what the operator chooses', () => {
  it('is only the capital, within the limits', () => {
    expect(CONFIG).toEqual({ kind: 'coin-basket', capital: '1000' });
    const refused = (capital: unknown) => () => parseCoinBasketConfig({ kind: COIN_BASKET, capital });
    expect(refused('1,000')).toThrow('Write the capital as a number of USDC, like 1000');
    expect(refused('499')).toThrow('The capital goes from 500 to 5000 USDC');
    expect(refused('5000.01')).toThrow('The capital goes from 500 to 5000 USDC');
  });
});

describe('when a basket is reviewed', () => {
  it('waits for the first Monday, then once a week', () => {
    const { basket, state } = setup(MONDAY - 3 * DAY);
    expect(basket.due(MONDAY - HOUR)).toBeUndefined();
    expect(basket.nextReview(MONDAY - HOUR)).toBe(MONDAY);
    expect(basket.due(NOW)).toBe(MONDAY);
    expect(basket.nextReview(NOW)).toBe(MONDAY);
    makeReview(basket, reading(), NOW);
    expect(basket.nextReview(NOW)).toBe(MONDAY + 7 * DAY);
    expect(basket.due(NOW + HOUR)).toBeUndefined();
    expect(basket.due(MONDAY + 7 * DAY - 1)).toBeUndefined();
    expect(basket.due(MONDAY + 7 * DAY)).toBe(MONDAY + 7 * DAY);
    expect(state).toMatchObject({ reviewed: MONDAY, rankedOn: MONDAY, reviews: 1, tradingSince: NOW });
  });

  it('begins at once when it is started on a Monday', () => {
    const { basket } = setup(MONDAY + 23 * HOUR);
    expect(basket.due(MONDAY + 23 * HOUR)).toBe(MONDAY);
    // What it could not read that day it reads the day after.
    expect(basket.due(MONDAY + 25 * HOUR)).toBe(MONDAY);
    expect(setup(MONDAY + 25 * HOUR).basket.due(MONDAY + 25 * HOUR)).toBeUndefined();
  });

  it('makes a Monday it missed later in the week', () => {
    expect(setup(MONDAY - DAY).basket.due(MONDAY + 3 * DAY)).toBe(MONDAY);
  });

  it('waits for what could not be read, says it once, and after six hours does without it', () => {
    const { basket } = setup();
    const some = reading(MONDAY, scored(), ['DOGE']);
    expect(basket.isReady(reading(), NOW)).toBe(true);
    expect(basket.isReady(some, NOW)).toBe(false);
    expect(basket.wait(some).map((e) => e.message)).toEqual([
      'The review waits for the next hour: the data of 1 market could not be read',
    ]);
    expect(basket.wait(some)).toEqual([]);
    expect(basket.isReady(some, MONDAY + 6 * HOUR)).toBe(true);
    // Too few coins because the sources are down is no answer: it goes on waiting.
    expect(basket.isReady(reading(MONDAY, scored(NAMES.slice(1)), ['C00']), MONDAY + 2 * DAY)).toBe(false);
  });

  it('touches nothing when too few coins qualify', () => {
    const { basket, state } = setup();
    makeReview(basket, reading(), NOW);
    const before = held(basket);
    const few = reading(MONDAY + 7 * DAY, scored(NAMES.slice(1)));
    expect(basket.isReady(few, NOW + 7 * DAY)).toBe(true);
    expect(basket.pass(few).message).toBe('Only 14 coins qualify this Monday and it takes 15: nothing was changed');
    expect(held(basket)).toEqual(before);
    expect(basket.due(NOW + 7 * DAY)).toBeUndefined();
    // The ranking is still the one of the week before.
    expect(state).toMatchObject({ reviews: 1, passed: 1, rankedOn: MONDAY });
  });
});

describe('a review', () => {
  it('opens the two sides for 40% of the money each, at the prices of the books', () => {
    const { basket, state } = setup();
    const events = makeReview(basket, reading(), NOW, { away: 0.0004 });
    expect(kinds(events)).toEqual([...Array.from({ length: 10 }, () => 'opened'), 'reviewed']);
    expect(held(basket)).toEqual([
      ...['C00', 'C01', 'C02', 'C03', 'C04'].map((c) => `${c} long`),
      ...['C10', 'C11', 'C12', 'C13', 'C14'].map((c) => `${c} short`),
    ]);
    expect(events[0]?.message).toBe('Opened C00, long, for 80.03 USDC: +0.0% a year of funding on Binance');
    expect(events[9]?.message).toBe('Opened C14, short, for 79.97 USDC: +73.0% a year of funding on Binance');
    expect(events.at(-1)?.message).toBe('Ranked 15 coins, 5 on each side: opened 10, closed 0, changed the size of 0');
    // 800 USD traded: 0.045% of fees and 0.04% taken by the books.
    const { account } = state;
    expect(account.orders).toBe(10);
    expect(Number(account.traded)).toBeCloseTo(800);
    expect(Number(account.fees)).toBeCloseTo(0.36);
    expect(Number(account.crossing)).toBeCloseTo(0.32);
    basket.follow(quotesAt(), NOW);
    expect(Number(basket.result())).toBeCloseTo(-0.68);
  });

  it('closes what leaves its side, opens the other one and evens out the rest', () => {
    const { basket, next } = setup();
    makeReview(basket, reading(), NOW);
    // C00 rose by half: it weighs too much. C14 and C01 change places.
    const later = next();
    const order = ['C14', ...NAMES.filter((c) => c !== 'C14' && c !== 'C01'), 'C01'];
    const week = 7 * DAY;
    const events = makeReview(later.basket, reading(MONDAY + week, scored(order)), NOW + week, {
      prices: { C00: 150 },
    });
    expect(kinds(events)).toEqual(['closed', 'closed', 'opened', 'opened', 'reviewed']);
    expect(events[0]?.message).toContain('Closed C01, long, its funding no longer puts it on this side: -0.07 USDC');
    expect(held(later.basket)).toContain('C01 short');
    expect(held(later.basket)).toContain('C14 long');
    // The money is now 1,039.5: C00 goes from 120 USD back to 83, the others gain 3 and are not worth an order.
    const { account } = later.basket;
    expect(Number(account.held('C00')?.size)).toBeCloseTo(0.5544, 3);
    expect(Number(account.held('C00')?.realized)).toBeCloseTo((0.8 - 0.5544) * 50, 1);
    expect(account.held('C02')?.size).toBe('0.8');
    expect(events.at(-1)?.details).toMatchObject({
      monday: MONDAY + week,
      resized: [{ coin: 'C00', side: 'long', at: '150' }],
    });
  });

  it('adds to a position that became too small, at the mean of the two prices', () => {
    const { basket, next } = setup();
    makeReview(basket, reading(), NOW);
    const { basket: later } = next();
    makeReview(later, reading(MONDAY + 7 * DAY), NOW + 7 * DAY, { prices: { C00: 60 } });
    const position = later.account.held('C00');
    // 48 USD left of 80, brought to 77.4 at a price of 60.
    expect(Number(position?.size)).toBeCloseTo(1.29, 2);
    expect(Number(position?.entry)).toBeCloseTo((0.8 * 100 + 0.49 * 60) / 1.29, 1);
    // What it lost so far does not change with what was added.
    expect(Number(later.result())).toBeCloseTo(-32 - 0.36 - 29.4 * 0.00045, 1);
  });

  it('leaves out until next Monday what a thin book cannot give', () => {
    const { basket } = setup();
    const events = makeReview(basket, reading(), NOW, { thin: ['C13'] });
    expect(kinds(events).filter((k) => k === 'opened')).toHaveLength(9);
    expect(events.find((e) => e.kind === 'skipped')?.message).toBe(
      'Left C13, short, as it was until next Monday: its order book is too thin or was not read',
    );
    expect(basket.leaving()).toEqual([]);
  });

  it('tries again at every step to close what a thin book did not let go', () => {
    const { basket, next } = setup();
    makeReview(basket, reading(), NOW);
    const { basket: later } = next();
    const order = ['C14', ...NAMES.filter((c) => c !== 'C14' && c !== 'C01'), 'C01'];
    const events = makeReview(later, reading(MONDAY + 7 * DAY, scored(order)), NOW + 7 * DAY, { thin: ['C14'] });
    expect(kinds(events)).toEqual(['closed', 'error', 'skipped', 'opened', 'reviewed']);
    expect(events[2]?.message).toContain('the other side is still open');
    expect(later.leaving().map((p) => p.coin)).toEqual(['C14']);
    const [stuck] = later.leaving();
    expect(kinds([later.leave(stuck!, undefined)])).toEqual(['error']);
    expect(kinds([later.leave(stuck!, bookAt(100))])).toEqual(['closed']);
    expect(later.leaving()).toEqual([]);
  });
});

describe('the hours between two reviews', () => {
  it('pays the shorts and charges the longs, hour by hour', () => {
    const { basket, state } = setup();
    makeReview(basket, reading(), NOW);
    const after = state.account.cash;
    const rates = new Map([
      [`C00/${String(MONDAY)}`, '-0.0001'],
      [`C14/${String(MONDAY)}`, '0.0002'],
    ]);
    const paid = (coin: string, hour: number) => {
      const own = rates.get(`${coin}/${String(hour)}`);
      return decimal(own ?? '0');
    };
    // The hour before the opening owes nothing; the one it was opened in is paid at its end.
    basket.payFunding(paid, quotesAt(), NOW + 1000);
    expect(state.account.cash).toBe(after);
    basket.payFunding(paid, quotesAt(), NOW + HOUR);
    expect(Number(state.account.funding)).toBeCloseTo(80 * 0.0003);
    expect(state.estimatedHours).toBe(0);
    // Once only.
    basket.payFunding(paid, quotesAt(), NOW + HOUR + 1000);
    expect(Number(state.account.funding)).toBeCloseTo(80 * 0.0003);
  });

  it('uses the rate of now for an hour that was not read, and says how many', () => {
    const { basket, state } = setup();
    makeReview(basket, reading(), NOW);
    basket.payFunding(() => undefined, quotesAt({}, '0.0001'), NOW + 2 * HOUR);
    expect(state.estimatedHours).toBe(20);
    // As much long as short: what one side pays, the other receives.
    expect(Number(state.account.funding)).toBeCloseTo(0);
    expect(Number(basket.account.held('C14')?.funding)).toBeCloseTo(80 * 0.0002);
  });

  it('closes a position in the minute its price touches the stop, never better than its level', () => {
    const { basket, state } = setup();
    makeReview(basket, reading(), NOW);
    const at = NOW + 30 * 60_000;
    const tape = (minutes: PerpMinute[]) => new Map(['C14', 'C00'].map((c) => [c, { from: NOW, minutes }]));
    expect(basket.stopOut(tape([minute(at, 51, 149, 100)]), NOW + HOUR)).toEqual([]);
    expect(basket.account.held('C14')?.checkedAt).toBe(NOW + HOUR);
    // Up to 155 and back within the hour: the short is out, the long is not.
    const [closed, ...others] = basket.stopOut(tape([minute(at, 99, 155, 120), minute(at + 60_000, 40, 41, 40)]), NOW);
    expect(others).toHaveLength(1);
    expect(closed?.message).toContain('Closed C00, long, its price went 50% against it since the last review');
    expect(closed?.details).toMatchObject({ reason: 'stop', at: '40' });
    expect(others[0]?.details).toMatchObject({ coin: 'C14', at: '151.5' });
    expect(state.stops).toBe(2);
    expect(held(basket)).toHaveLength(8);
  });

  it('counts the stop from the price of the last review', () => {
    const { basket, next } = setup();
    makeReview(basket, reading(), NOW);
    const { basket: later } = next();
    makeReview(later, reading(MONDAY + 7 * DAY), NOW + 7 * DAY, { prices: { C14: 140, C00: 103 } });
    const stops = ['C14', 'C00'].map((c) => stopPriceOf(later.account.held(c)!));
    expect(stops).toEqual(['210', '51.5']);
    // Without its trades the price of now decides.
    later.follow(quotesAt({ C14: 211 }), NOW + 8 * DAY);
    expect(later.stopOut(new Map(), NOW + 8 * DAY).map((e) => e.details.coin)).toEqual(['C14']);
  });

  it('settles at its last price a coin that has none for three steps', () => {
    const { basket } = setup();
    makeReview(basket, reading(), NOW);
    const without = quotesAt();
    without.delete('C00');
    basket.follow(without, NOW + HOUR);
    basket.follow(without, NOW + 2 * HOUR);
    expect(basket.leaving()).toEqual([]);
    basket.follow(without, NOW + 3 * HOUR - 5000);
    const [gone] = basket.leaving();
    expect(basket.leave(gone!, undefined).message).toContain('Closed C00, long, the exchange closed its market');
    expect(held(basket)).toHaveLength(9);
  });

  it('keeps the deepest fall from the most money it had', () => {
    const { basket, state } = setup();
    makeReview(basket, reading(), NOW);
    const priced = (price: number) => {
      basket.follow(quotesAt({ C00: price }), NOW);
      basket.measure();
    };
    priced(225);
    expect(Number(state.peak)).toBeCloseTo(1099.64);
    priced(87.5);
    expect(state.deepest).toBeCloseTo(0.1, 3);
    priced(150);
    expect(state.deepest).toBeCloseTo(0.1, 3);
    expect(basket.fall()).toBeCloseTo(60 / 1099.64, 3);
  });
});

describe('the end of a trial', () => {
  it('closes everything and says how it went', () => {
    const { basket } = setup();
    makeReview(basket, reading(), NOW);
    basket.leaveAll();
    const events = basket.leaving().map((p) => basket.leave(p, bookAt(100)));
    expect(new Set(kinds(events))).toEqual(new Set(['closed']));
    expect(events[0]?.message).toContain('the trial was stopped');
    expect(basket.account.positions).toEqual([]);
    expect(basket.finish()).toMatchObject({ kind: 'stopped', message: 'Stopped: -0.72 USDC in all' });
  });
});
