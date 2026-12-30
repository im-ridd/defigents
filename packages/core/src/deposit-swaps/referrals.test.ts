import { describe, expect, it } from 'vitest';
import { amount } from '../amount.ts';
import { decimal } from '../decimal.ts';
import { swapKeptUsd } from './referrals.ts';

/** 1,000 USDC. */
const sent = amount(1_000_000_000n, 6);
const kept = (provider: string, appFeeBps: number, price = '1'): string =>
  swapKeptUsd({ provider, appFeeBps, sent }, decimal(price));

describe('what stays with us of a swap', () => {
  it('is our percentage of what was sent, in dollars', () => {
    expect(kept('kyberswap', 100)).toBe('10');
    expect(kept('relay', 30, '0.9998')).toBe('2.9994');
  });

  it('is half of the fee where the service keeps the other half', () => {
    expect(kept('near-intents', 200)).toBe('10');
  });

  it('is nothing without a fee, and never rounded up', () => {
    expect(kept('kyberswap', 0)).toBe('0');
    expect(swapKeptUsd({ provider: 'relay', appFeeBps: 1, sent: amount(19_999n, 6) }, decimal('1'))).toBe('0.000001');
  });
});
