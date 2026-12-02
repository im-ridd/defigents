import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { coinOfSymbol, pricedAsDollar, sameCoinPrice } from './coins.ts';

describe('coins', () => {
  it('knows a coin by any of its symbols, whatever the case', () => {
    expect(coinOfSymbol('weth')?.key).toBe('ethereum');
    expect(coinOfSymbol('SOL')?.key).toBe('solana');
    expect(coinOfSymbol('cbBTC')?.key).toBe('bitcoin');
    expect(coinOfSymbol('USD₮0')?.usdStable).toBe(true);
    expect(coinOfSymbol('STETH')).toBeUndefined();
    expect(coinOfSymbol(null)).toBeUndefined();
  });

  it('accepts a price within 5% of the coin, and a dollar within 2%', () => {
    expect(sameCoinPrice(decimal('3900'), decimal('4000'))).toBe(true);
    expect(sameCoinPrice(decimal('3700'), decimal('4000'))).toBe(false);
    expect(sameCoinPrice(decimal('1'), decimal('0'))).toBe(false);
    expect(pricedAsDollar(decimal('0.985'))).toBe(true);
    expect(pricedAsDollar(decimal('1.03'))).toBe(false);
  });
});
