import { describe, expect, it } from 'vitest';
import type { AssetId } from '../ids/caip.ts';
import { classifyTransaction, netMovements } from './model.ts';

const ETH = 'eip155:1/slip44:60' as AssetId;
const USDC = 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' as AssetId;

describe('netMovements', () => {
  it('sums per asset and drops what nets to zero', () => {
    expect(
      netMovements([
        { assetId: USDC, delta: -100n },
        { assetId: ETH, delta: 5n },
        { assetId: USDC, delta: 40n },
        { assetId: ETH, delta: -5n },
      ]),
    ).toEqual([{ assetId: USDC, delta: -60n }]);
  });
});

describe('classifyTransaction', () => {
  it('reads the kind from the net movements', () => {
    expect(classifyTransaction('success', [{ assetId: USDC, delta: -1n }])).toBe('send');
    expect(classifyTransaction('success', [{ assetId: USDC, delta: 1n }])).toBe('receive');
    expect(
      classifyTransaction('success', [
        { assetId: USDC, delta: -1n },
        { assetId: ETH, delta: 1n },
      ]),
    ).toBe('swap');
    expect(classifyTransaction('success', [])).toBe('contract');
    expect(classifyTransaction('failed', [{ assetId: USDC, delta: -1n }])).toBe('failed');
  });
});
