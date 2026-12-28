import { describe, expect, it } from 'vitest';
import { aggregate, BASE, HOUR } from './bars.ts';
import { planProblem, type Plan } from './plan.ts';
import { barsFrom, START } from './testing.ts';
import { follow, resultInRisks } from './trade.ts';

const horizon = { fillHours: 1, holdHours: 2 };
const costs = { market: 0.001, limit: 0.0002 };
const long: Plan = { side: 'long', limit: null, stop: 95, target: 110 };

describe('trades of the eye test', () => {
  it('builds longer candles that keep the extremes, the last one still forming', () => {
    const hours = aggregate(barsFrom(Array.from({ length: 13 }, (_, i) => 100 + (i === 5 ? 9 : i))), '1h');
    expect(hours).toHaveLength(2);
    expect(hours[0]).toEqual({ time: START, open: 100, high: 111, low: 100, close: 111, volume: 12 });
    expect(hours[1]?.volume).toBe(1);
  });

  it('pays a target its distance less a market and a limit cost', () => {
    const trade = follow(long, 100, barsFrom([100, 104, 111]), horizon, costs);
    expect(trade?.reason).toBe('target');
    expect(trade?.gross).toBeCloseTo(0.1, 9);
    expect(trade?.cost).toBeCloseTo(0.0012, 9);
    expect(resultInRisks(trade!)).toBeCloseTo((0.1 - 0.0012) / 0.05, 9);
    expect(resultInRisks(trade!, 0)).toBeCloseTo(2, 9);
  });

  it('makes a short the mirror of a long', () => {
    const short: Plan = { side: 'short', limit: null, stop: 105, target: 90 };
    const trade = follow(short, 100, barsFrom([100, 95, 89]), horizon, costs);
    expect(trade?.reason).toBe('target');
    expect(trade?.gross).toBeCloseTo(0.1, 9);
  });

  it('lets the stop win when stop and target are in the same candle', () => {
    const bar = { time: START, open: 100, high: 120, low: 90, close: 118, volume: 1 };
    const trade = follow(long, 100, [bar], horizon, costs);
    expect(trade?.reason).toBe('stop');
    expect(resultInRisks(trade!, 0)).toBeCloseTo(-1, 9);
  });

  it('charges the jump of a price that opens past the stop', () => {
    const calm = { time: START, open: 100, high: 101, low: 99, close: 100, volume: 1 };
    const jump = { time: START + BASE, open: 80, high: 81, low: 79, close: 80, volume: 1 };
    expect(resultInRisks(follow(long, 100, [calm, jump], horizon, costs)!, 0)).toBeCloseTo(-4, 9);
  });

  it('closes at the last candle allowed when time runs out', () => {
    const trade = follow(long, 100, barsFrom(Array.from({ length: 60 }, () => 101)), horizon, costs);
    expect(trade).toMatchObject({ reason: 'time', exitTime: START + 2 * HOUR });
  });

  it('fills a limit order only when the price goes through it, within its time', () => {
    const plan: Plan = { side: 'long', limit: 98, stop: 95, target: 101 };
    expect(follow(plan, 100, barsFrom([99, 98, 99]), horizon, costs)).toBeNull();
    const filled = follow(plan, 100, barsFrom([99, 97.9, 102]), horizon, costs);
    expect(filled?.reason).toBe('target');
    expect(filled?.cost).toBeCloseTo(0.0004, 9);
    const late = [...Array.from({ length: 13 }, () => 99), 97];
    expect(follow(plan, 100, barsFrom(late), horizon, costs)).toBeNull();
  });

  it('does not give the target in the candle that fills a limit order', () => {
    const plan: Plan = { side: 'long', limit: 98, stop: 95, target: 99 };
    const bar = { time: START, open: 100, high: 100, low: 97, close: 98, volume: 1 };
    expect(follow(plan, 100, [bar], horizon, costs)?.reason).toBe('time');
  });

  it.each([
    [{}, null],
    [{ stop: 101 }, /stop/],
    [{ target: 99 }, /target/],
    [{ limit: 101 }, /better side/],
    [{ stop: 99.99 }, /too close/],
    [{ stop: Number.NaN }, /positive/],
  ])('checks a plan: %o', (changes, problem) => {
    const found = planProblem({ ...long, ...changes }, 100);
    if (problem === null) expect(found).toBeNull();
    else expect(found).toMatch(problem);
  });
});
