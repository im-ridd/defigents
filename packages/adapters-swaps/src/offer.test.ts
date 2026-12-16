import { SOLANA_SWAP_CHAIN, SWAP_CHAINS } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { KYBERSWAP_CHAINS } from './kyberswap.ts';
import { VELORA_CHAINS } from './velora.ts';

describe('the swap offer of core', () => {
  it('names exactly the chains a route serves', () => {
    const served = [...new Set([...KYBERSWAP_CHAINS.keys(), ...VELORA_CHAINS])].map((id) => `eip155:${String(id)}`);
    const offered = SWAP_CHAINS.map((c) => c.chain);
    expect(new Set(offered)).toEqual(new Set([...served, SOLANA_SWAP_CHAIN]));
    expect(offered).toHaveLength(new Set(offered).size);
  });
});
