import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { coinDecimals, swapValueUsd } from './swap-value.ts';

const USDC = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const ETH = 'eip155:42161/slip44:60';
const SOL = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501';

describe('swap value in USD', () => {
  it('takes the larger side, valuing the chain coin without its asset row', () => {
    const sold = { asset: USDC, amount: 100_000_000n, decimals: 6, usd: decimal('1') };
    const bought = { asset: ETH, amount: 30_000_000_000_000_000n, decimals: undefined, usd: decimal('4000') };
    expect(swapValueUsd(sold, bought)).toBe('120');
    expect(swapValueUsd({ ...sold, usd: undefined }, bought)).toBe('120');
    expect(swapValueUsd(sold, { ...bought, usd: undefined })).toBe('100');
  });

  it('is undefined when no side can be valued', () => {
    const unknown = { asset: 'eip155:1/erc20:0x1', amount: 5n, decimals: undefined, usd: decimal('2') };
    expect(swapValueUsd(unknown, { ...unknown, usd: undefined })).toBeUndefined();
  });

  it('knows the decimals of every EVM chain coin and of SOL only', () => {
    expect([coinDecimals(ETH), coinDecimals('eip155:56/slip44:714'), coinDecimals(SOL), coinDecimals(USDC)]).toEqual([
      18,
      18,
      9,
      undefined,
    ]);
  });
});
