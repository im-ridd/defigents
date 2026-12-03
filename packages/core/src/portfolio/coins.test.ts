import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { coinOfSymbol, pricedAsDollar, sameCoinPrice, inFamilyOf } from './coins.ts';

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

describe('inFamilyOf', () => {
  it('takes BTC derivatives near the price of BTC, not BTC itself nor a lookalike', () => {
    expect(inFamilyOf('bitcoin', 'LBTC', decimal('51900'), decimal('52000'))).toBe(true);
    expect(inFamilyOf('bitcoin', 'SolvBTC', decimal('51700'), decimal('52000'))).toBe(true);
    // WBTC is the coin itself (same coin, not similar); a "BTC" token at $3 is not BTC.
    expect(inFamilyOf('bitcoin', 'WBTC', decimal('52000'), decimal('52000'))).toBe(false);
    expect(inFamilyOf('bitcoin', 'BTCX', decimal('3'), decimal('52000'))).toBe(false);
  });

  it('takes ETH staking tokens worth a little more than ETH, as their rewards accrue', () => {
    expect(inFamilyOf('ethereum', 'wstETH', decimal('1900'), decimal('1580'))).toBe(true);
    expect(inFamilyOf('ethereum', 'weETH', decimal('1690'), decimal('1580'))).toBe(true);
    expect(inFamilyOf('ethereum', 'ETHFI', decimal('0.9'), decimal('1580'))).toBe(false);
    expect(inFamilyOf('solana', 'JITOSOL', decimal('80'), decimal('65'))).toBe(false);
  });
});
