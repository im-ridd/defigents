import { describe, expect, it } from 'vitest';
import { barsThrough, sideways, START, swingsThat, upsideDown } from './ideas-fixtures.test-support.ts';
import { rangeBreaks } from './range-break.ts';
import { lookForIdeas } from './signals.ts';

const H4 = 4 * 3_600_000;
/** Two highs and two lows of a range between 100 and 110 (the last low is the candle 48), then upwards. */
const range = sideways(60, 100, 110);
const breaking = barsThrough([...range, 110, 112], H4);

describe('the break of a sideways range', () => {
  it('is the first close outside, and tells the range it came out of', () => {
    const found = rangeBreaks(breaking);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ index: 61, side: 'long', from: START + 12 * H4 });
    expect(found[0]!.top).toBeCloseTo(110.11, 6);
    expect(found[0]!.bottom).toBeCloseTo(99.9, 6);
  });

  it('is the same downwards', () => {
    const [up] = rangeBreaks(breaking);
    const found = rangeBreaks(upsideDown(breaking));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ index: 61, side: 'short', from: START + 12 * H4 });
    expect(found[0]!.atr).toBeCloseTo(up!.atr, 10);
    expect(found[0]!.bottom).toBeCloseTo(1e4 / up!.top, 6);
  });

  it('is not there while the price stays inside, nor when only the wick goes out', () => {
    expect(rangeBreaks(barsThrough([...range, 110, 108], H4))).toEqual([]);
    const wick = barsThrough([...range, 110, 109], H4).map((b, i) => (i === 61 ? { ...b, high: 113 } : b));
    expect(rangeBreaks(wick)).toEqual([]);
  });

  it('needs highs at about the same price', () => {
    const second = range.map((close, i) => (i > 24 && i < 48 ? 100 + (close - 100) * 1.3 : close));
    expect(rangeBreaks(barsThrough([...second, 110, 114], H4))).toEqual([]);
  });

  it('needs a range that is not over: not after a close well under it', () => {
    const closes = [...sideways(55, 100, 110), 97, 100, 104, 108, 112];
    expect(rangeBreaks(barsThrough(closes, H4)).filter((b) => b.side === 'long')).toEqual([]);
  });

  it('gives an idea with a stop at two ranges, a target at three and twelve days of patience', () => {
    const { latest } = lookForIdeas('range-break', 'ETH', breaking, swingsThat('agitated'));
    const { atr } = rangeBreaks(breaking)[0]!;
    const at = START + 62 * H4;
    expect(latest).toMatchObject({
      plan: { coin: 'ETH', side: 'long', entry: 112, at, until: at + 72 * H4, trailing: null },
      facts: { volume: 1, btcSwings: 'agitated' },
    });
    expect(Math.log(112 / latest!.plan.stop)).toBeCloseTo(2 * atr, 10);
    expect(Math.log(latest!.plan.target! / 112)).toBeCloseTo(3 * atr, 10);
  });

  it('is an idea only of its own candle', () => {
    const later = lookForIdeas('range-break', 'ETH', barsThrough([...range, 110, 112, 113], H4), swingsThat('calm'));
    expect(later.latest).toBeNull();
    expect(later.all().map((i) => i.plan.at)).toEqual([START + 62 * H4]);
  });
});
