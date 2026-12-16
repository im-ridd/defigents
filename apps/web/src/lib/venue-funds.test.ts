import type { VenueAccountResponse } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { idleSpot, transferLimit, truncateDecimals } from './venue-funds.ts';

const account = (spotUsdc: string, withdrawable: string): VenueAccountResponse => ({
  venue: 'venue:hyperliquid',
  network: 'mainnet',
  account: '0x0000000000000000000000000000000000000001',
  equity: withdrawable,
  withdrawable,
  marginUsed: '0',
  spotUsdc,
  positions: [],
  trading: 'enabled',
  tradingKeyExpiresAt: null,
  deposit: null,
});

describe('venue funds', () => {
  it('cuts decimals without rounding up', () => {
    expect(truncateDecimals('19.98000000', 6)).toBe('19.98');
    expect(truncateDecimals('0.123456789', 6)).toBe('0.123456');
    expect(truncateDecimals('7', 6)).toBe('7');
    expect(truncateDecimals('3.0000001', 6)).toBe('3');
  });

  it('offers the spot USDC towards perp and the withdrawable towards spot', () => {
    const a = account('19.98000000', '4.5');
    expect(transferLimit(a, 'to-perp')).toBe('19.98');
    expect(transferLimit(a, 'to-spot')).toBe('4.5');
    expect(idleSpot(a)).toBe(true);
    expect(idleSpot(account('0.001', '1'))).toBe(false);
  });
});
