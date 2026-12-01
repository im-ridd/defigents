import { describe, expect, it } from 'vitest';
import { rebuildStates } from './rebuild.ts';

const ETH = 'eip155:1/slip44:60';
const USDC = 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';

describe('rebuildStates', () => {
  it('walks back from the first snapshot, bucket by bucket, down to an empty wallet', () => {
    const result = rebuildStates({
      walletId: 'w',
      chainId: 'eip155:1',
      anchorBucket: 2,
      anchor: [{ assetId: ETH, raw: 70n, decimals: 18 }],
      flows: [
        // Before the range: 100 ETH received.
        { assetId: ETH, bucket: -1, delta: 100n },
        // Bucket 1: 50 ETH swapped for 1000 USDC (and a fee of 1).
        { assetId: ETH, bucket: 1, delta: -51n },
        { assetId: USDC, bucket: 1, delta: 1000n },
        // Bucket 2, before the snapshot: the USDC sold for 21 ETH.
        { assetId: USDC, bucket: 2, delta: -1000n },
        { assetId: ETH, bucket: 2, delta: 21n },
      ],
      decimals: new Map([[USDC, 6]]),
    });
    expect(result.states.map((s) => [s.bucket, s.balances])).toEqual([
      [-1, [{ assetId: ETH, raw: 100n, decimals: 18 }]],
      [0, [{ assetId: ETH, raw: 100n, decimals: 18 }]],
      [
        1,
        [
          { assetId: ETH, raw: 49n, decimals: 18 },
          { assetId: USDC, raw: 1000n, decimals: 6 },
        ],
      ],
    ]);
    expect(result.opening.size).toBe(0);
  });

  it('reports what the history does not explain, and never shows a negative balance', () => {
    const result = rebuildStates({
      walletId: 'w',
      chainId: 'eip155:1',
      anchorBucket: 0,
      anchor: [{ assetId: ETH, raw: 10n, decimals: 18 }],
      // 30 ETH left in the history, but the wallet never received them (an inflow is missing).
      flows: [{ assetId: ETH, bucket: 0, delta: -30n }],
      decimals: new Map(),
    });
    expect(result.states).toEqual([
      { walletId: 'w', chainId: 'eip155:1', bucket: -1, balances: [{ assetId: ETH, raw: 40n, decimals: 18 }] },
    ]);
    expect(result.opening).toEqual(new Map([[ETH, 40n]]));

    const short = rebuildStates({
      walletId: 'w',
      chainId: 'eip155:1',
      anchorBucket: 0,
      anchor: [],
      flows: [{ assetId: ETH, bucket: 0, delta: 5n }],
      decimals: new Map([[ETH, 18]]),
    });
    expect(short.states[0]?.balances).toEqual([]);
    expect(short.opening).toEqual(new Map([[ETH, -5n]]));
  });
});
