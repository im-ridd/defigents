import { describe, expect, it } from 'vitest';
import { evmChainByEvmId } from './chains.ts';

describe('evmChainByEvmId', () => {
  it('knows the networks of the catalogue, retired ones included', () => {
    expect(evmChainByEvmId(42161)?.name).toBe('Arbitrum One');
    expect(evmChainByEvmId(100)?.name).toBe('Gnosis');
    expect(evmChainByEvmId(424_242)).toBeUndefined();
  });

  it('gives nothing for a number that is no network id', () => {
    expect([0, -1, 1.5, Number.NaN].map(evmChainByEvmId)).toEqual([undefined, undefined, undefined, undefined]);
  });
});
