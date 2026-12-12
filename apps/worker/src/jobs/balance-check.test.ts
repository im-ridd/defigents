import { evmChainId, walletAddress, type NativeBalanceReader } from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { failoverReader } from './balance-check.ts';

const ETHEREUM = evmChainId(1);
const GNOSIS = evmChainId(100);
const wallet = walletAddress('eip155', '0x00000000000000000000000000000000000000aa');

function reader(
  id: string,
  chains: readonly string[],
  balance: () => Promise<bigint>,
  calls: string[],
): NativeBalanceReader {
  return {
    id,
    supportsChain: (c) => chains.includes(c),
    nativeAsset: () => 'eip155:1/slip44:60' as ReturnType<NativeBalanceReader['nativeAsset']>,
    balanceAt: () => {
      calls.push(id);
      return balance();
    },
    blockTime: () => Promise.resolve(new Date(0)),
  };
}

describe('failoverReader', () => {
  it('moves to the next reader when one fails, and stays there for the rest of the run', async () => {
    const calls: string[] = [];
    const paused = () => Promise.reject(new ProviderError('alchemy', 'rate-limited', 'monthly quota'));
    const both = failoverReader(
      [
        reader('alchemy', [ETHEREUM], paused, calls),
        reader('drpc', [ETHEREUM, GNOSIS], () => Promise.resolve(5n), calls),
      ],
      ETHEREUM,
    );
    expect(await both?.balanceAt(wallet, ETHEREUM, 10n)).toBe(5n);
    expect(await both?.balanceAt(wallet, ETHEREUM, 11n)).toBe(5n);
    expect(calls).toEqual(['alchemy', 'drpc', 'drpc']);
    expect(both?.id).toBe('drpc');
  });

  it('only the readers of the chain; none gives undefined; the last failure surfaces', async () => {
    const calls: string[] = [];
    const down = () => Promise.reject(new ProviderError('drpc', 'transient', 'HTTP 500'));
    const gnosis = failoverReader(
      [reader('alchemy', [ETHEREUM], () => Promise.resolve(1n), calls), reader('drpc', [GNOSIS], down, calls)],
      GNOSIS,
    );
    await expect(gnosis?.balanceAt(wallet, GNOSIS, 10n)).rejects.toMatchObject({ kind: 'transient' });
    expect(calls).toEqual(['drpc']);
    expect(failoverReader([], GNOSIS)).toBeUndefined();
  });

  it('a bug is not a provider failure: it surfaces at once', async () => {
    const calls: string[] = [];
    const bug = () => Promise.reject(new TypeError('broken'));
    const ethereum = failoverReader(
      [reader('alchemy', [ETHEREUM], bug, calls), reader('drpc', [ETHEREUM], () => Promise.resolve(1n), calls)],
      ETHEREUM,
    );
    await expect(ethereum?.balanceAt(wallet, ETHEREUM, 10n)).rejects.toThrow('broken');
    expect(calls).toEqual(['alchemy']);
  });
});
