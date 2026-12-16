import { describe, expect, it } from 'vitest';
import { parseAssetId } from '../ids/caip.ts';
import { SWAP_CHAINS, swapChain } from './swap-tokens.ts';

describe('swap offer', () => {
  it('lists each chain once, its coin first, every token on its chain and once', () => {
    expect(new Set(SWAP_CHAINS.map((c) => c.chain)).size).toBe(SWAP_CHAINS.length);
    for (const { chain, tokens } of SWAP_CHAINS) {
      expect(parseAssetId(tokens[0]?.asset ?? '').assetNamespace).toBe('slip44');
      expect(new Set(tokens.map((t) => t.asset)).size).toBe(tokens.length);
      for (const token of tokens) {
        const parts = parseAssetId(token.asset);
        expect(parts.chainId).toBe(chain);
        if (parts.assetNamespace === 'erc20') expect(parts.assetReference).toBe(parts.assetReference.toLowerCase());
      }
    }
  });

  it('finds a chain, and nothing where no route serves', () => {
    expect(swapChain('eip155:42161')?.tokens.map((t) => t.symbol)).toEqual([
      'ETH',
      'USDC',
      'USDT',
      'WETH',
      'WBTC',
      'ARB',
    ]);
    expect(swapChain('eip155:100')).toBeUndefined();
  });
});
