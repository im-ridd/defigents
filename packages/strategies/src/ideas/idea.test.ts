import { describe, expect, it } from 'vitest';
import { followIdea, resultOf, startOf, type IdeaCandle, type IdeaPlan } from './idea.ts';

const HOUR = 3_600_000;
const AT = Date.UTC(2027, 0, 4);

const plan = (over: Partial<IdeaPlan> = {}): IdeaPlan => ({
  coin: 'BTC',
  side: 'long',
  entry: 100,
  at: AT,
  stop: 98,
  target: 103,
  until: AT + 5 * HOUR,
  trailing: null,
  ...over,
});

type Prices = readonly [open: number, high: number, low: number, close: number];

/** Candles from the entry on; `atr` and `leaves` as the signal tells them. */
const candles = (prices: readonly Prices[], atr: number | null = null, leavesAt = -1): IdeaCandle[] =>
  prices.map(([open, high, low, close], i) => ({
    bar: { time: AT + i * HOUR, open, high, low, close, volume: 1 },
    atr,
    leaves: i === leavesAt,
  }));

const follow = (p: IdeaPlan, list: readonly IdeaCandle[], atr: number | null = null) =>
  followIdea(p, startOf(p, atr), list, HOUR);

const QUIET: Prices = [100, 101, 99, 100];

describe('an idea followed to its end', () => {
  it('ends at its target, and counts what it made in what it risked, costs taken off', () => {
    const { result } = follow(plan(), candles([QUIET, [100, 103.5, 100, 102]]));
    expect(result).toMatchObject({ ending: 'target', price: 103, at: AT + 2 * HOUR });
    expect(result!.result).toBeCloseTo((0.03 - 0.0013) / 0.02, 10);
  });

  it('counts the stop first when a candle touches both', () => {
    const { result } = follow(plan(), candles([[100, 104, 97, 103]]));
    expect(result).toMatchObject({ ending: 'stop', price: 98 });
    expect(result!.result).toBeCloseTo(-1.065, 10);
  });

  it('closes at the open when the price jumps past the stop', () => {
    expect(follow(plan(), candles([QUIET, [96, 97, 95, 97]])).result).toMatchObject({ ending: 'stop', price: 96 });
  });

  it('is the same on the short side', () => {
    const short = plan({ side: 'short', stop: 102, target: 97 });
    expect(follow(short, candles([[100, 101, 96.5, 98]])).result).toMatchObject({ ending: 'target', price: 97 });
    expect(follow(short, candles([[100, 102.5, 96, 98]])).result).toMatchObject({ ending: 'stop', price: 102 });
    expect(resultOf(short, 97)).toBeCloseTo((0.03 - 0.0013) / 0.02, 10);
  });

  it('closes when its time is over, at the close', () => {
    const { result } = follow(plan(), candles([QUIET, QUIET, QUIET, QUIET, [100, 101, 99, 100.5], QUIET]));
    expect(result).toMatchObject({ ending: 'time', price: 100.5, at: AT + 5 * HOUR });
  });

  it('closes when its signal leaves', () => {
    const { result } = follow(plan(), candles([QUIET, [100, 101, 99, 99.5], QUIET], null, 1));
    expect(result).toMatchObject({ ending: 'exit', price: 99.5, at: AT + 2 * HOUR });
  });

  it('moves a trailing stop after the best price, only in favour, and from the next candle', () => {
    const trailing = plan({ target: null, until: null, trailing: 2 });
    const rise: Prices = [100, 110, 99, 109];
    const { progress, result } = follow(trailing, candles([rise], 1), 1);
    expect(result).toBeNull();
    expect(progress).toEqual({ through: AT + HOUR, stop: 108, best: 110, atr: 1 });
    // The range widens: the stop stays where it was.
    const wider = candles([rise, [109, 109.5, 108.5, 109]], 1).map((c, i) => (i === 1 ? { ...c, atr: 5 } : c));
    expect(follow(trailing, wider, 1).progress.stop).toBe(108);
    const back = candles([rise, [109, 109, 107, 107.5]], 1);
    expect(follow(trailing, back, 1).result).toMatchObject({ ending: 'trailing', price: 108 });
  });

  it('goes on from where it was, the same as in one go', () => {
    const trailing = plan({ target: null, until: null, trailing: 2 });
    const all = candles([QUIET, [100, 104, 100, 103], [103, 106, 102.5, 105], [105, 105, 103, 104]], 1);
    let now = startOf(trailing, 1);
    let end = null;
    for (let i = 1; i <= all.length && end === null; i += 1) {
      // Every look has the older candles too: they are not followed twice.
      ({ progress: now, result: end } = followIdea(trailing, now, all.slice(0, i), HOUR));
    }
    expect({ progress: now, result: end }).toEqual(follow(trailing, all, 1));
    expect(end).toMatchObject({ ending: 'trailing', price: 104 });
  });
});
