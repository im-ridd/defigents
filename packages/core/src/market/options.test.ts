import { describe, expect, it } from 'vitest';
import { normalCdf, optionDelta, optionsGauges, type OptionQuote } from './options.ts';

const NOW = Date.UTC(2026, 11, 7, 8);
const DAY_MS = 86_400_000;

const option = (
  kind: OptionQuote['kind'],
  strike: number,
  markIv: number,
  days = 30,
  openInterest = 1,
): OptionQuote => ({
  expiryMs: NOW + days * DAY_MS,
  strike,
  kind,
  markIv,
  underlying: 100,
  openInterest,
});

describe('options gauges', () => {
  it('computes the normal distribution and Black-Scholes deltas', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1.96)).toBeCloseTo(0.025, 3);
    // At the money a call is about 0.5, a put about -0.5; far out of the money they go to zero.
    expect(optionDelta(option('call', 100, 60), NOW)).toBeCloseTo(0.53, 2);
    expect(optionDelta(option('put', 100, 60), NOW)).toBeCloseTo(-0.47, 2);
    expect(optionDelta(option('call', 300, 60), NOW)).toBeLessThan(0.001);
    expect(optionDelta(option('call', 100, 60, -1), NOW)).toBeUndefined();
  });

  it('reads the 25-delta skew on the expiry closest to a month, and the put/call ratio on all', () => {
    const quotes = [
      // About a month: puts dearer than calls.
      option('put', 80, 75, 31, 4),
      option('put', 90, 68, 31, 2),
      option('call', 110, 58, 31, 3),
      option('call', 120, 61, 31, 1),
      // Too near to read the skew on, still counted in the ratio.
      option('put', 95, 90, 2, 2),
      option('call', 105, 40, 2, 2),
    ];
    const gauges = optionsGauges(quotes, NOW);
    // 25-delta put: strike 90 (delta about -0.29); 25-delta call: 110 (about 0.31).
    expect(gauges.skew25d).toBe('10');
    expect(gauges.putCallRatio).toBe('1.3333');
    expect(optionsGauges(quotes.slice(4), NOW).skew25d).toBeNull();
    expect(optionsGauges([option('put', 90, 60)], NOW).putCallRatio).toBeNull();
  });
});
