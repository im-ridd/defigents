import { describe, expect, it } from 'vitest';
import { firstPlan, nudged, planLines, planText, toggledLevel, withEntry, withPrice } from './order.ts';
import { duration, signedRisks, wonShare } from './text.ts';

const market = { price: 100, range: 2, costs: 0.0017 };

describe('the order of the Eye test', () => {
  it('starts from a stop and a target at the same distance, on the right sides', () => {
    expect(firstPlan('long', market)).toEqual({ side: 'long', limit: null, stop: 97, target: 103 });
    expect(firstPlan('short', market)).toEqual({ side: 'short', limit: null, stop: 103, target: 97 });
  });

  it('waits on the better side of the price', () => {
    expect(withEntry(firstPlan('long', market), true, market).limit).toBe(99);
    const short = withEntry(firstPlan('short', market), true, market);
    expect(short.limit).toBe(101);
    expect(withEntry(short, false, market).limit).toBeNull();
  });

  it('moves a price a little at a time, and leaves alone what is not a price', () => {
    const plan = firstPlan('long', market);
    expect(nudged(plan, 'stop', true, market).stop).toBeCloseTo(97.2, 9);
    expect(nudged(plan, 'stop', false, { ...market, range: 0.01 }).stop).toBeCloseTo(96.99, 9);
    expect(withPrice(plan, 'stop', Number.NaN)).toBe(plan);
    expect(withPrice(plan, 'stop', 0)).toBe(plan);
  });

  it('says what is at stake, or why the order cannot be placed', () => {
    const plan = { ...firstPlan('long', market), target: 106 };
    expect(planText(plan, market)).toEqual({
      problem: false,
      text: 'You risk 1 to win 2.0. Costs take about 6% of the risk.',
    });
    expect(planText({ ...plan, stop: 101 }, market)).toMatchObject({ problem: true });
  });

  it('draws the entry, the stop and the target, and lets only the open ones move', () => {
    const plan = firstPlan('long', market);
    expect(planLines(plan, market, true).map((x) => [x.label, x.draggable])).toEqual([
      ['Buy at market', false],
      ['Stop −3%', true],
      ['Target +3%', true],
    ]);
    expect(planLines(plan, market, false).some((x) => x.draggable)).toBe(false);
    expect(planLines(null, market, true)).toEqual([]);
  });

  it('adds a level with a tap, and takes away the one tapped', () => {
    expect(toggledLevel([95], 99, 0.5)).toEqual([95, 99]);
    expect(toggledLevel([95, 95.6], 95.4, 0.5)).toEqual([95]);
  });
});

describe('the words of the Eye test', () => {
  it('says how long', () => {
    expect([5, 60, 150, 1440, 1500, -240].map(duration)).toEqual(['5m', '1h', '2h 30m', '1d', '1d 1h', '4h']);
  });

  it('says how it went', () => {
    expect([signedRisks(1.254), signedRisks(-0.5)]).toEqual(['+1.25', '−0.50']);
    expect(wonShare({ count: 3, won: 2, mean: 0, total: 0, t: null })).toBe('67%');
    expect(wonShare({ count: 0, won: 0, mean: 0, total: 0, t: null })).toBe('—');
  });
});
