import type { VenueAccountResponse } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { depositProblem, idleSpot, transferLimit, truncateDecimals, withdrawProblem } from './venue-funds.ts';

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

  it('checks a deposit against the USDC and the ETH on Arbitrum, and a withdrawal against the free margin (3-10g)', () => {
    const chain = 'eip155:42161';
    const usdc = `${chain}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;
    const deposit = {
      chain,
      asset: usdc,
      bridge: '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7',
      minimum: '5000000',
      decimals: 6,
    };
    const holdings = [
      { assetId: usdc.toUpperCase().replace('EIP155', 'eip155'), chainId: chain, amount: '20' },
      { assetId: `${chain}/slip44:60`, chainId: chain, amount: '0.001' },
    ];
    expect(depositProblem(20_000_000n, deposit, 'Arbitrum', holdings)).toBeNull();
    expect(depositProblem(20_000_001n, deposit, 'Arbitrum', holdings)).toBe(
      'More than the wallet holds: 20 USDC on Arbitrum',
    );
    expect(depositProblem(5_000_000n, deposit, 'Arbitrum', holdings.slice(0, 1))).toBe(
      'No ETH on Arbitrum to pay the network fee',
    );
    expect(depositProblem(5_000_000n, deposit, 'Arbitrum', undefined)).toBeNull();
    expect(withdrawProblem(4_500_000n, account('0', '4.5000009'))).toBeNull();
    expect(withdrawProblem(4_500_001n, account('0', '4.5'))).toBe('More than is free to withdraw: $4.50');
  });
});
