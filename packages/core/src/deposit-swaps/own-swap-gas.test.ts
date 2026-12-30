import { describe, expect, it } from 'vitest';
import { chainId } from '../ids/caip.ts';
import { lacksOwnSwapGas, ownSwapGas } from './own-swap-gas.ts';

const ARBITRUM = chainId('eip155', '42161');
const SOLANA = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const GWEI = 10n ** 9n;

describe('the gas of an address of ours', () => {
  it('is enough on EVM chains as long as it pays the price of the moment', async () => {
    const { swap } = await ownSwapGas(ARBITRUM, () => Promise.resolve(GWEI));
    // An approval of 60,000 gas, after it was sent all it needed.
    expect(lacksOwnSwapGas(ARBITRUM, swap - 60_000n * GWEI, swap)).toBe(false);
    expect(lacksOwnSwapGas(ARBITRUM, swap / 2n, swap)).toBe(false);
    expect(lacksOwnSwapGas(ARBITRUM, swap / 2n - 1n, swap)).toBe(true);
  });

  it('is all of it on Solana, where the amounts do not change', async () => {
    const { swap } = await ownSwapGas(SOLANA, () => Promise.reject(new Error('not asked')));
    expect(lacksOwnSwapGas(SOLANA, swap, swap)).toBe(false);
    expect(lacksOwnSwapGas(SOLANA, swap - 1n, swap)).toBe(true);
  });
});
