import { SWAP_CHAINS } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { findEvmChain } from './chains.ts';

describe('the swap offer of core on EVM chains', () => {
  it('starts each chain with its coin as the catalog writes it, on chains the platform reads', () => {
    for (const { chain, tokens } of SWAP_CHAINS.filter((c) => c.chain.startsWith('eip155:'))) {
      const known = findEvmChain(chain);
      expect(known, chain).toBeDefined();
      expect(tokens[0]?.asset).toBe(known?.nativeAsset);
      expect(tokens[0]?.symbol).toBe(known?.nativeSymbol);
    }
  });
});
