import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { afterAnchors, pastValue, reasonsView, type PastInput } from './past-value.ts';

const SOL = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501';
const BONK = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:bonk';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const START = new Date('2026-01-01T00:00:00Z');

function input(flows: PastInput['past']['flows'], complete = true): PastInput {
  return {
    past: {
      anchors: [
        {
          walletId: 'w',
          chainId: SOLANA,
          bucketStart: START,
          balances: [{ assetId: SOL, raw: 3_000_000_000n, decimals: 9 }],
        },
      ],
      complete: new Set(complete ? [`w|${SOLANA}`] : []),
      started: new Set([`w|${SOLANA}`]),
      flows,
    },
    index: (start) => (start === null ? -1 : 2),
    decimals: new Map([
      [SOL, 9],
      [BONK, 5],
    ]),
    spam: new Set([BONK]),
    latestPrices: new Map([
      [SOL, decimal('150')],
      [BONK, decimal('1')],
    ]),
  };
}

describe('pastValue', () => {
  it('rebuilds complete histories and calls them exact when they explain the whole balance', () => {
    const result = pastValue(
      input([
        { walletId: 'w', chainId: SOLANA, assetId: SOL, bucketStart: null, delta: 3_000_000_000n, complete: true },
      ]),
    );
    expect(result.states.map((s) => s.bucket)).toEqual([-1, 0, 1]);
    expect(result.rebuiltBefore).toBe(2);
    expect(result.approximate.size).toBe(0);
  });

  it('lets the rebuilt past replace the snapshots read before the anchor (a wrong early reading)', () => {
    const result = pastValue(
      input([
        { walletId: 'w', chainId: SOLANA, assetId: SOL, bucketStart: null, delta: 3_000_000_000n, complete: true },
      ]),
    );
    expect(result.anchors).toEqual(new Map([[`w|${SOLANA}`, 2]]));
    // An early snapshot that missed the balance (bucket 0), the anchor's own bucket, and another wallet.
    const snapshots = [
      { walletId: 'w', chainId: SOLANA, bucket: 0 },
      { walletId: 'w', chainId: SOLANA, bucket: 2 },
      { walletId: 'x', chainId: SOLANA, bucket: 0 },
    ];
    expect(afterAnchors(snapshots, result.anchors)).toEqual(snapshots.slice(1));
  });

  it('calls a network approximate when a dollar or more is unexplained, never for spam or dust', () => {
    // 1 SOL (150 USD) arrived without a transaction in the history.
    const missing = pastValue(
      input([
        { walletId: 'w', chainId: SOLANA, assetId: SOL, bucketStart: null, delta: 2_000_000_000n, complete: true },
      ]),
    );
    expect([...missing.approximate]).toEqual([SOLANA]);
    // 2 SOL moved in, 3 SOL held: 1 SOL (150 USD) more than the history explains.
    expect(reasonsView(missing.reasons, new Map([[SOLANA, 'Solana']]), new Map([[SOL, 'SOL']]))).toEqual([
      { chainName: 'Solana', reason: 'unexplained', assets: [{ symbol: 'SOL', amount: '1', valueUsd: '150' }] },
    ]);
    const dust = pastValue(
      input([
        { walletId: 'w', chainId: SOLANA, assetId: SOL, bucketStart: null, delta: 2_999_999_000n, complete: true },
        { walletId: 'w', chainId: SOLANA, assetId: BONK, bucketStart: null, delta: -900_000_000n, complete: true },
      ]),
    );
    expect(dust.approximate.size).toBe(0);
  });

  it('leaves the snapshots alone while the history loads, and says so', () => {
    const result = pastValue(input([], false));
    expect(result.states).toEqual([]);
    expect(result.anchors.size).toBe(0);
    expect(result.rebuiltBefore).toBeNull();
    expect([...result.loading]).toEqual([SOLANA]);
    expect(result.approximate.size).toBe(0);
  });

  it('leaves them alone for a complete history without transactions, called unexplained', () => {
    const result = pastValue(input([]));
    expect(result.states).toEqual([]);
    expect(result.anchors.size).toBe(0);
    expect(result.rebuiltBefore).toBeNull();
    expect(result.reasons.get(SOLANA)?.reason).toBe('unexplained');
  });

  it('leaves them alone for networks without history too, called approximate', () => {
    const base = input([], false);
    const result = pastValue({ ...base, past: { ...base.past, started: new Set() } });
    expect(result.states).toEqual([]);
    expect([...result.approximate]).toEqual([SOLANA]);
    expect(result.loading.size).toBe(0);
    expect(result.reasons.get(SOLANA)?.reason).toBe('no-history');
  });
});
