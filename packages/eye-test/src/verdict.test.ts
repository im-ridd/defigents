import { describe, expect, it } from 'vitest';
import { seededRandom } from './random.ts';
import { checks, shareWorseThan, summarize } from './verdict.ts';

describe('verdict of the eye test (ADR 0061)', () => {
  it('compares the average with its own uncertainty', () => {
    const x = summarize([1, -1, 2, 2]);
    expect(x).toMatchObject({ count: 4, won: 3, mean: 1, total: 4 });
    expect(x.t).toBeCloseTo(1 / Math.sqrt(2) / Math.sqrt(1 / 4), 9);
    expect(summarize([]).t).toBeNull();
  });

  it('finds chance worse than someone who always knows, and not worse than someone who guesses', () => {
    const list = <T>(make: (i: number) => T): T[] => Array.from({ length: 40 }, (_, i) => make(i));
    const knows = list((plan) => list((question) => (plan === question ? 1 : -1)));
    expect(shareWorseThan(1, knows, seededRandom(1))).toBe(1);
    const random = seededRandom(3);
    const guess = list(() => list(() => (random() < 0.5 ? 1 : -1)));
    const share = shareWorseThan(summarize(guess.map((row, i) => row[i] ?? 0)).mean, guess, seededRandom(2));
    expect(share).toBeGreaterThan(0.02);
    expect(share).toBeLessThan(0.98);
  });

  it('does not pass one lucky trade', () => {
    const net = [...Array.from({ length: 99 }, () => -0.01), 100];
    const passed = checks({ net, doubleCosts: net, betterThanChance: 0.99 }).map((x) => x.passed);
    expect(passed).toEqual([true, false, true, true, false]);
  });
});
