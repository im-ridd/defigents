import { decimal, decimalFromNumber, type PerpBook, type PerpQuote } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { BasketEvent } from '../basket/held.ts';
import type { CoinView } from './conditions.ts';
import { firstNightOf, ICHIMOKU, ichimokuCandleDays, parseIchimokuConfig } from './config.ts';
import { IchimokuTrial, newIchimokuTrial, type IchimokuState } from './trial.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.UTC(2027, 0, 11);
const NOW = MIDNIGHT + 10 * MINUTE;
const CONFIG = parseIchimokuConfig({ kind: ICHIMOKU, capital: '1000' });

/** A new long signal at 100 that moves 8 a day: 1% of the money at the stop is about 41.7 USDC. */
const signal = (coin: string, over: Partial<CoinView> = {}): CoinView => ({
  coin,
  listed: true,
  volume: 1e7,
  close: 100,
  kijun: 90,
  range: 8,
  side: 'long',
  missing: [],
  since: 1,
  ...over,
});
const quote = (coin: string, mark: number): PerpQuote => ({
  venue: 'hyperliquid',
  coin,
  mark: decimalFromNumber(mark),
  funding: decimal('0'),
  volume24h: decimal('10000000'),
});
const bookAt = (price: number, size = 1000): PerpBook => {
  const level = { price: decimalFromNumber(price), size: decimalFromNumber(size) };
  return { bids: [level], asks: [level] };
};

function setup(state: IchimokuState = newIchimokuTrial(CONFIG, MIDNIGHT - HOUR)) {
  const trial = new IchimokuTrial(state, CONFIG);
  /** A whole night, as the worker makes it: what leaves first, then the new signals at the books' prices. */
  const night = (
    coins: readonly CoinView[],
    options: { day?: number; now?: number; price?: number; thin?: readonly string[] } = {},
  ): BasketEvent[] => {
    const { day = MIDNIGHT, price = 100, thin = [] } = options;
    const now = options.now ?? day + 10 * MINUTE;
    const quotes = new Map(coins.map((c) => [c.coin, quote(c.coin, price)]));
    trial.follow(quotes, now);
    const events = trial.review({ day, coins, unread: [] });
    events.push(...trial.leaving().map((p) => trial.leave(p, bookAt(price))));
    for (const s of trial.signals(now)) {
      events.push(trial.open(s, quotes, bookAt(price, thin.includes(s.coin) ? 0.001 : 1000), now));
    }
    return [...events, trial.reviewed(events)];
  };
  return { state, trial, night };
}

const kinds = (events: readonly BasketEvent[]): string[] => events.map((e) => e.kind);
const held = (trial: IchimokuTrial): string[] => trial.account.positions.map((p) => `${p.coin} ${p.side}`);

describe('what the operator chooses', () => {
  it('is only the capital, within the limits', () => {
    expect(CONFIG).toEqual({ kind: 'ichimoku', capital: '1000' });
    const refused = (capital: unknown) => () => parseIchimokuConfig({ kind: ICHIMOKU, capital });
    expect(refused('1,000')).toThrow('Write the capital as a number of USDC, like 1000');
    expect(refused('999')).toThrow('The capital goes from 1000 to 5000 USDC');
    expect(refused('5000.01')).toThrow('The capital goes from 1000 to 5000 USDC');
  });
});

describe('when the coins are looked at', () => {
  it('is once a day, at once after the start and also hours late', () => {
    const { trial, night } = setup();
    expect(trial.due(MIDNIGHT - HOUR)).toBe(MIDNIGHT - DAY);
    night([]);
    expect(trial.due(NOW + HOUR)).toBeUndefined();
    expect(trial.nextReview(NOW + HOUR)).toBe(MIDNIGHT + DAY);
    expect(trial.nextReview(MIDNIGHT + DAY + HOUR)).toBe(MIDNIGHT + DAY);
    expect(trial.due(MIDNIGHT + DAY + 9 * HOUR)).toBe(MIDNIGHT + DAY);
  });

  it('can open the night just gone in its first six hours, the next one after that', () => {
    expect(firstNightOf(MIDNIGHT + 6 * HOUR - 1)).toBe(MIDNIGHT);
    expect(firstNightOf(MIDNIGHT + 6 * HOUR)).toBe(MIDNIGHT + DAY);
  });

  it('reads two hundred days, up to yesterday', () => {
    const { from, to } = ichimokuCandleDays(MIDNIGHT);
    expect([(MIDNIGHT - from.getTime()) / DAY, (MIDNIGHT - to.getTime()) / DAY]).toEqual([200, 1]);
  });

  it('waits two hours for what could not be read, saying it once, and never judges with a source down', () => {
    const { trial } = setup();
    const some = { day: MIDNIGHT, coins: [signal('A')], unread: ['B'] };
    expect(trial.isReady({ ...some, unread: [] }, NOW)).toBe(true);
    expect(trial.isReady(some, NOW)).toBe(false);
    expect(trial.wait(some).map((e) => e.message)).toEqual([
      'The review waits for the next hour: the data of 1 market could not be read',
    ]);
    expect(trial.wait(some)).toEqual([]);
    expect(trial.isReady(some, MIDNIGHT + 2 * HOUR)).toBe(true);
    expect(trial.isReady({ ...some, coins: [] }, MIDNIGHT + 9 * HOUR)).toBe(false);
  });
});

describe('what is opened', () => {
  it('is what met all the conditions for the first time, for 1% of the money at its stop', () => {
    const { trial, night, state } = setup();
    const short = signal('S', { side: 'short', kijun: 110 });
    const others = [signal('OLD', { since: 2 }), signal('FOUR', { since: 0, missing: ['chikou'] })];
    const events = night([signal('A'), short, ...others]);
    expect(kinds(events)).toEqual(['opened', 'opened', 'reviewed']);
    expect(held(trial)).toEqual(['A long', 'S short']);
    const [long, below] = trial.account.positions;
    expect(Number(long?.size)).toBeCloseTo(0.41666, 4);
    expect([long?.stop, below?.stop]).toEqual(['76', '124']);
    expect(events[0]?.message).toBe(
      'Opened A, long, for 41.67 USDC at 100: all five conditions are met since yesterday, safety stop at 76',
    );
    expect(events.at(-1)?.message).toBe('Looked at 4 coins, 3 meet all the conditions: opened 2, closed 0');
    expect(state).toMatchObject({ reviews: 1, reviewed: MIDNIGHT, tradingSince: NOW, crowdedOut: 0 });
  });

  it('is never more than a fifth of the money, nor less than the smallest order', () => {
    const { trial, night } = setup();
    const events = night([signal('CALM', { range: 0.5 }), signal('WILD', { range: 40 })]);
    expect(Number(trial.account.held('CALM')?.size)).toBeCloseTo(2);
    expect(events[1]).toMatchObject({
      kind: 'skipped',
      message: 'Did not open WILD, long: its position would be under 10 USDC',
    });
  });

  it('keeps ten positions at most, the most traded first', () => {
    const { trial, night, state } = setup();
    const coins = Array.from({ length: 12 }, (_, i) => signal(`C${String(i)}`));
    const events = night(coins);
    expect(trial.account.positions).toHaveLength(10);
    expect(events.at(-1)?.message).toContain('opened 10, closed 0, left C10, C11 as all the places are taken');
    expect(state.crowdedOut).toBe(2);
  });

  it('is nothing when the night is looked at more than six hours late, but the list is there', () => {
    const { trial, night, state } = setup();
    expect(kinds(night([signal('A')], { now: MIDNIGHT + 6 * HOUR }))).toEqual(['reviewed']);
    expect(trial.account.positions).toEqual([]);
    expect(state).toMatchObject({ tradingSince: null, reviewed: MIDNIGHT });
    expect(state.coins).toHaveLength(1);
  });

  it('leaves out a coin whose book is too thin, or that has no price', () => {
    const { trial, night } = setup();
    expect(kinds(night([signal('A')], { thin: ['A'] }))).toEqual(['skipped', 'reviewed']);
    expect(trial.open(signal('B'), new Map(), bookAt(100), NOW).message).toBe('Did not open B, long: it has no price');
  });

  it('does not take a coin it only looks at because it is held, nor one it holds already', () => {
    const { trial, night } = setup();
    night([signal('A')]);
    night([signal('A'), signal('B', { listed: false })], { day: MIDNIGHT + DAY });
    expect(held(trial)).toEqual(['A long']);
  });

  it('never puts a stop under zero', () => {
    const { trial, night } = setup(newIchimokuTrial({ ...CONFIG, capital: decimal('5000') }, MIDNIGHT));
    night([signal('WILD', { range: 40 })]);
    expect(trial.account.held('WILD')?.stop).toBe('0');
    expect(trial.stopOut(new Map(), NOW + HOUR)).toEqual([]);
  });
});

describe('what is closed', () => {
  it('is what ended its day beyond its Kijun, and its place is free at once', () => {
    const { trial, night } = setup();
    const coins = Array.from({ length: 10 }, (_, i) => signal(`C${String(i)}`));
    night([...coins.slice(1), signal('S', { side: 'short', kijun: 110 })]);
    const later = [
      signal('C1', { close: 89.9, missing: ['kijun'], since: 0 }),
      signal('S', { side: 'short', close: 109.9, kijun: 110, since: 2 }),
      signal('NEW'),
      ...coins.slice(2).map((c) => ({ ...c, since: 2 })),
    ];
    const events = night(later, { day: MIDNIGHT + DAY });
    expect(kinds(events)).toEqual(['closed', 'opened', 'reviewed']);
    expect(events[0]?.message).toContain('Closed C1, long, its day ended beyond the Kijun line: -0.04 USDC');
    expect(held(trial)).not.toContain('C1 long');
    expect(held(trial)).toContain('NEW long');
  });

  it('can turn to the other side in the same night', () => {
    const { trial, night } = setup();
    night([signal('A')]);
    night([signal('A', { side: 'short', kijun: 110 })], { day: MIDNIGHT + DAY });
    expect(held(trial)).toEqual(['A short']);
  });

  it('waits for tomorrow, and says so, when the candles of a position are missing', () => {
    const { trial, night } = setup();
    night([signal('A')]);
    const events = trial.review({ day: MIDNIGHT + DAY, coins: [], unread: ['A'] });
    expect(events.map((e) => e.message)).toEqual([
      'Kept A, long, without looking at its Kijun: its candles are missing today',
    ]);
    expect(trial.leaving()).toEqual([]);
  });

  it('is also what reaches its safety stop between two nights', () => {
    const { night, state } = setup();
    night([signal('A')]);
    const minute = { start: NOW, low: decimal('75.9'), high: decimal('100'), close: decimal('80') };
    const saved = new IchimokuTrial(JSON.parse(JSON.stringify(state)) as IchimokuState, CONFIG);
    const [closed] = saved.stopOut(new Map([['A', { from: NOW, minutes: [minute] }]]), NOW + HOUR);
    expect(closed?.message).toContain('Closed A, long, its price reached the safety stop');
    // 1% under its level of 76.
    expect(closed?.details).toMatchObject({ reason: 'stop', at: '75.24' });
    expect(Number(saved.result())).toBeCloseTo(-10.35, 1);
  });
});
