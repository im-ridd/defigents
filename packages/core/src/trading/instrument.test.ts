import { describe, expect, it } from 'vitest';
import {
  hyperliquidPriceRule,
  isValidPrice,
  isValidSize,
  lotOfDecimals,
  notionalOf,
  roundPrice,
  roundSize,
} from './instrument.ts';
import { BTC_PERP, d, SOL_PACIFICA } from './trading-fixtures.test-support.ts';

describe('instruments', () => {
  it("follows Hyperliquid's price rule: 6 decimals less the size decimals on perps, 8 on spot", () => {
    expect(hyperliquidPriceRule('perp', 5)).toEqual({ kind: 'significant', figures: 5, maxDecimals: 1 });
    expect(hyperliquidPriceRule('spot', 2)).toEqual({ kind: 'significant', figures: 5, maxDecimals: 6 });
    expect(hyperliquidPriceRule('perp', 7)).toEqual({ kind: 'significant', figures: 5, maxDecimals: 0 });
    expect(lotOfDecimals(5)).toBe('0.00001');
    expect(lotOfDecimals(0)).toBe('1');
  });

  it('rounds sizes down to the lot', () => {
    expect(roundSize(BTC_PERP, d('0.123456789'))).toBe('0.12345');
    expect(roundSize(SOL_PACIFICA, d('1.239'))).toBe('1.23');
  });

  it('rounds prices on the side that favours the order', () => {
    expect(roundPrice(BTC_PERP, d('97123.45'), 'buy')).toBe('97123');
    expect(roundPrice(BTC_PERP, d('97123.45'), 'sell')).toBe('97124');
    expect(roundPrice(BTC_PERP, d('9712.345'), 'buy')).toBe('9712.3');
    expect(roundPrice(SOL_PACIFICA, d('142.016'), 'buy')).toBe('142.01');
    expect(roundPrice(SOL_PACIFICA, d('142.011'), 'sell')).toBe('142.02');
  });

  it('tells valid prices and sizes', () => {
    expect(isValidPrice(BTC_PERP, d('97123'))).toBe(true);
    expect(isValidPrice(BTC_PERP, d('123456'))).toBe(true);
    expect(isValidPrice(BTC_PERP, d('9712.3'))).toBe(true);
    expect(isValidPrice(BTC_PERP, d('97123.5'))).toBe(false);
    expect(isValidPrice(BTC_PERP, d('0'))).toBe(false);
    expect(isValidPrice(SOL_PACIFICA, d('142.015'))).toBe(false);
    expect(isValidSize(BTC_PERP, d('0.00001'))).toBe(true);
    expect(isValidSize(BTC_PERP, d('0.000015'))).toBe(false);
    expect(isValidSize(BTC_PERP, d('0'))).toBe(false);
  });

  it('values an order exactly', () => {
    expect(notionalOf(d('0.00015'), d('97123'))).toBe('14.56845');
  });
});
