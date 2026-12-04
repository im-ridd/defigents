import { BTC_REFERENCE, decimal, EUR_REFERENCE } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { rateSeries, ratesOf } from './rates.ts';

describe('ratesOf', () => {
  it('reads dollars per euro and per bitcoin from the reference prices, null when missing', () => {
    expect(ratesOf(new Map([[EUR_REFERENCE, decimal('1.08')]]))).toEqual({ eur: '1.08', btc: null });
  });
});

describe('rateSeries', () => {
  it('carries each rate forward from its bucket, null before the first one known', () => {
    const prices = [
      { assetId: BTC_REFERENCE, usd: decimal('90000'), bucket: 2 },
      { assetId: EUR_REFERENCE, usd: decimal('1.1'), bucket: -1 },
      { assetId: BTC_REFERENCE, usd: decimal('95000'), bucket: 4 },
    ];
    expect(rateSeries(prices, [0, 2, 3, 4, 7])).toEqual([
      { eur: '1.1', btc: null },
      { eur: '1.1', btc: '90000' },
      { eur: '1.1', btc: '90000' },
      { eur: '1.1', btc: '95000' },
      { eur: '1.1', btc: '95000' },
    ]);
  });
});
