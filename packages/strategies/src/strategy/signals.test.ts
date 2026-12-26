import { decimal, HYPERLIQUID, perpAssetId } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { priceGapRefusal, signalMarket } from './signals.ts';

const d = decimal;

describe('the signals of a bot that trades on another venue', () => {
  it("come from Hyperliquid's candles", () => {
    expect(signalMarket('SOL')).toBe(perpAssetId(HYPERLIQUID, 'SOL'));
  });

  it('open nothing while the two prices are more than 1% apart, either way', () => {
    expect(priceGapRefusal(d('101'), d('100'))).toBeNull();
    expect(priceGapRefusal(d('99'), d('100'))).toBeNull();
    expect(priceGapRefusal(d('101.01'), d('100'))).toContain("more than 1% from Hyperliquid's");
    expect(priceGapRefusal(d('98.99'), d('100'))).toContain("more than 1% from Hyperliquid's");
  });

  it('open nothing while one of the two prices is not known', () => {
    expect(priceGapRefusal(null, d('100'))).toContain('cannot be compared');
    expect(priceGapRefusal(d('100'), null)).toContain('cannot be compared');
  });
});
