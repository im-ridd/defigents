import { describe, expect, it } from 'vitest';
import type { Bar } from '../indicators/bar.ts';
import { IDEA_RULES, roundTripCost } from './config.ts';
import { barsThrough, noise, swingsThat } from './ideas-fixtures.test-support.ts';
import { lookForIdeas } from './signals.ts';

const HOUR = 3_600_000;
const BREAKOUTS = ['breakout', 'nearest-level'] as const;

/** Eighty days of hours that wander, with a push now and then that breaks out. */
function wandering(): Bar[] {
  const next = noise(11);
  let price = 100;
  const closes = Array.from({ length: 1900 }, (_, i) => {
    const way = Math.floor(i / 200) % 2 === 0 ? 1 : -1;
    const push = Math.floor(i / 40) % 5 === 4 ? 0.003 * way : 0;
    price *= Math.exp(0.004 * next() + push);
    return price;
  });
  return barsThrough(closes, HOUR);
}

const bars = wandering();

describe('the ideas of the breakouts', () => {
  it.each(BREAKOUTS)('%s: come only while Bitcoin is calm', (signal) => {
    const calm = lookForIdeas(signal, 'BTC', bars, swingsThat('calm')).all();
    expect(calm.length).toBeGreaterThan(0);
    expect(new Set(calm.map((i) => i.facts.btcSwings))).toEqual(new Set(['calm']));
    expect(lookForIdeas(signal, 'BTC', bars, swingsThat('agitated')).all()).toEqual([]);
  });

  it.each(BREAKOUTS)('%s: have a stop at two ranges, a trailing stop at six and no target', (signal) => {
    for (const { plan, atr } of lookForIdeas(signal, 'BTC', bars, swingsThat('calm')).all()) {
      const away = plan.side === 'long' ? plan.entry - plan.stop : plan.stop - plan.entry;
      expect(away).toBeCloseTo(2 * atr!, 8);
      expect(plan).toMatchObject({ target: null, until: null, trailing: 6 });
    }
  });

  it.each(BREAKOUTS)('%s: are left on a signal the other way', (signal) => {
    const look = lookForIdeas(signal, 'BTC', bars, swingsThat('calm'));
    const leaves = new Map(
      (['long', 'short'] as const).map((side) => [
        side,
        new Map(look.candlesFor(side).map((c) => [c.bar.time + HOUR, c.leaves])),
      ]),
    );
    for (const { plan } of look.all()) {
      expect(leaves.get(plan.side === 'long' ? 'short' : 'long')?.get(plan.at)).toBe(true);
    }
  });

  it('are the last candle’s when it gives one', () => {
    const swings = swingsThat('calm');
    const last = lookForIdeas('breakout', 'BTC', bars, swings).all().at(-1)!;
    const until = bars.findIndex((b) => b.time + HOUR === last.plan.at) + 1;
    expect(lookForIdeas('breakout', 'BTC', bars.slice(0, until), swings).latest).toEqual(last);
    expect(lookForIdeas('breakout', 'BTC', bars.slice(0, until - 1), swings).latest?.plan.at).not.toBe(last.plan.at);
  });
});

describe('the rules of the signals', () => {
  it('name each coin once, and cost less on the two largest', () => {
    for (const { coins } of Object.values(IDEA_RULES)) expect(new Set(coins).size).toBe(coins.length);
    expect(IDEA_RULES['range-break'].coins).toHaveLength(30);
    expect([roundTripCost('ETH'), roundTripCost('SOL')]).toEqual([0.0013, 0.0017]);
  });
});
