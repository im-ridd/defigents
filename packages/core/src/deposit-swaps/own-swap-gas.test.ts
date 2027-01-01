import { describe, expect, it } from 'vitest';
import { chainId } from '../ids/caip.ts';
import { lacksOwnSwapGas, ownSwapGas, type OwnSwapGasReads } from './own-swap-gas.ts';

const ARBITRUM = chainId('eip155', '42161');
const SOLANA = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const GWEI = 10n ** 9n;
const RENTS = { least: 329_600n, token: 767_350n };
const reads = (over: Partial<OwnSwapGasReads>): OwnSwapGasReads => ({
  gasPrice: () => Promise.reject(new Error('not asked')),
  rents: () => Promise.reject(new Error('not asked')),
  ...over,
});
const onSolana = () => ownSwapGas(SOLANA, reads({ rents: () => Promise.resolve(RENTS) }));

describe('the gas of an address of ours', () => {
  it('is enough on EVM chains as long as it pays the price of the moment', async () => {
    const { swap } = await ownSwapGas(ARBITRUM, reads({ gasPrice: () => Promise.resolve(GWEI) }));
    // An approval of 60,000 gas, after it was sent all it needed.
    expect(lacksOwnSwapGas(ARBITRUM, swap - 60_000n * GWEI, swap)).toBe(false);
    expect(lacksOwnSwapGas(ARBITRUM, swap / 2n, swap)).toBe(false);
    expect(lacksOwnSwapGas(ARBITRUM, swap / 2n - 1n, swap)).toBe(true);
  });

  it('is all of it on Solana, where the amounts do not change', async () => {
    const { swap } = await onSolana();
    expect(lacksOwnSwapGas(SOLANA, swap, swap)).toBe(false);
    expect(lacksOwnSwapGas(SOLANA, swap - 1n, swap)).toBe(true);
  });

  it('goes on Solana by what the network asks for an account today', async () => {
    expect(await onSolana()).toEqual({ swap: 1_696_950n, send: 929_600n, more: 1_367_350n, reserve: 2_464_300n });
  });
});
