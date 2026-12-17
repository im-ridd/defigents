import { describe, expect, it } from 'vitest';
import type { SendableAsset } from './agents-send.ts';
import { feeCoinHeld, fundsProblem, spendOf, unitsOf } from './funds.ts';

const ARB = 'eip155:42161';
const asset = (over: Partial<SendableAsset>): SendableAsset => ({
  family: 'eip155',
  chain: ARB,
  chainName: 'Arbitrum One',
  asset: `${ARB}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`,
  symbol: 'USDC',
  decimals: 6,
  amount: '25.5',
  contract: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
  logoUrl: null,
  priceUsd: '1',
  valueUsd: '25.5',
  ...over,
});
const usdc = asset({});
const eth = asset({
  asset: `${ARB}/slip44:60`,
  symbol: 'ETH',
  decimals: 18,
  amount: '0.002',
  contract: null,
});

describe('funds (3-10g)', () => {
  it('reads decimals in base units, dropping digits past the coin', () => {
    expect(unitsOf('12.3456789', 6)).toBe(12_345_678n);
    expect(unitsOf('5', 6)).toBe(5_000_000n);
    expect(unitsOf('-1', 6)).toBe(0n);
  });

  it('finds the network coin held on a chain', () => {
    expect(feeCoinHeld(ARB, [usdc, eth])).toBe('0.002');
    expect(feeCoinHeld(ARB, [usdc])).toBeNull();
    expect(feeCoinHeld(ARB, [usdc, { ...eth, amount: '0' }])).toBeNull();
  });

  it('refuses more than held, a network without its fee coin, and all of the fee coin', () => {
    expect(fundsProblem(spendOf(usdc, 25_500_000n, [usdc, eth]))).toBeNull();
    expect(fundsProblem(spendOf(usdc, 25_500_001n, [usdc, eth]))).toBe(
      'More than the wallet holds: 25.5 USDC on Arbitrum One',
    );
    expect(fundsProblem(spendOf(usdc, 1n, [usdc]))).toBe('No ETH on Arbitrum One to pay the network fee');
    expect(fundsProblem(spendOf(eth, 2_000_000_000_000_000n, [usdc, eth]))).toBe('Leave some ETH for the network fee');
    expect(fundsProblem(spendOf(eth, 'max', [usdc, eth]))).toBeNull();
    expect(fundsProblem(spendOf(eth, 1_000_000_000_000_000n, [usdc, eth]))).toBeNull();
  });
});
