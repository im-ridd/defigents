import { describe, expect, it } from 'vitest';
import { fractionPercent, longPercent, perpCoinName, plainPercent, sidesText, tradersSides } from './smart-money.ts';

describe('smart money words', () => {
  it('writes fractions as percentages', () => {
    expect(fractionPercent('0.125')).toBe('+12.5%');
    expect(fractionPercent('-0.031')).toBe('−3.1%');
    expect(fractionPercent(null)).toBe('');
    expect(plainPercent('0.1')).toBe('10%');
    expect(plainPercent(null)).toBe('—');
  });
});

describe('positioning', () => {
  it('splits the money and counts the sides', () => {
    expect(longPercent({ longUsd: '300000', shortUsd: '100000' })).toBe(75);
    expect(longPercent({ longUsd: '0', shortUsd: '0' })).toBe(50);
    expect(sidesText({ longs: 23, shorts: 7 })).toBe('23 long · 7 short');
  });

  it('adds up the traders of a coin and knows which symbols can be perps', () => {
    expect(
      tradersSides([
        { side: 'long', valueUsd: '100' },
        { side: 'long', valueUsd: '50.5' },
        { side: 'short', valueUsd: '20' },
      ]),
    ).toEqual({ longs: 2, shorts: 1, longUsd: '150.5', shortUsd: '20' });
    expect(perpCoinName('kPEPE')).toBe('kPEPE');
    expect(perpCoinName('USDC.e')).toBeUndefined();
    expect(perpCoinName(null)).toBeUndefined();
  });
});
