import { describe, expect, it } from 'vitest';
import { keptShareBps, ownSwapKeep } from './own-swap-keep.ts';

/** 100 USDC, with 5 cents of gas and 1 cent to send our part. */
const TERMS = { sellAmount: 100_000_000n, gas: 50_000n, appFeeBps: 0, sending: 10_000n };

describe('what stays with us of a deposit', () => {
  it('is the gas alone without a fee, and both with one', () => {
    expect(ownSwapKeep(TERMS)).toEqual({ gas: 50_000n, fee: 0n, feeApart: false });
    expect(ownSwapKeep({ ...TERMS, appFeeBps: 100 })).toEqual({ gas: 50_000n, fee: 1_000_000n, feeApart: true });
  });

  it('is never more than the signer lets go, and what is over comes out of the gas', () => {
    expect(ownSwapKeep({ ...TERMS, gas: 50_000_000n })).toMatchObject({ gas: 10_000_000n, fee: 0n });
    expect(ownSwapKeep({ ...TERMS, gas: 50_000n, appFeeBps: 1000 })).toMatchObject({ gas: 0n, fee: 10_000_000n });
  });

  it('is nothing when sending it would take half of it or more', () => {
    expect(ownSwapKeep({ ...TERMS, gas: 20_000n })).toMatchObject({ gas: 20_000n, fee: 0n });
    expect(ownSwapKeep({ ...TERMS, gas: 19_999n })).toEqual({ gas: 0n, fee: 0n, feeApart: false });
  });

  it('goes in two transactions only when each is worth one', () => {
    // 0.01% of 100 USDC is what sending it costs; 0.02% is worth it.
    const apart = (over: Partial<typeof TERMS>): boolean => ownSwapKeep({ ...TERMS, ...over }).feeApart;
    expect([1, 2].map((appFeeBps) => apart({ appFeeBps }))).toEqual([false, true]);
    expect(apart({ appFeeBps: 100, gas: 19_999n })).toBe(false);
    // A deposit in the network's own coin gives no gas back: the fee leaves alone.
    expect(apart({ appFeeBps: 100, gas: 0n })).toBe(true);
  });

  it('fits in what the signer lets go also as two shares, each rounded up', () => {
    for (const sellAmount of [7n, 12_345n, 99_999_999n, 1_234_567_890_123_456_789n]) {
      for (const appFeeBps of [1, 100, 950, 999, 1000]) {
        const { gas, fee } = ownSwapKeep({ sellAmount, gas: sellAmount, appFeeBps, sending: 0n });
        expect(keptShareBps(sellAmount, gas) + keptShareBps(sellAmount, fee)).toBeLessThanOrEqual(1000);
      }
    }
  });

  it('is agreed with the signer as the least share that covers it', () => {
    expect([0n, 1n, 10_000n, 10_001n, 10_000_000n].map((kept) => keptShareBps(100_000_000n, kept))).toEqual([
      0, 1, 1, 2, 1000,
    ]);
    // Of an odd amount, it always covers it and never goes over the most.
    for (const sellAmount of [7n, 12_345n, 99_999_999n, 1_234_567_890_123_456_789n]) {
      const { gas } = ownSwapKeep({ sellAmount, gas: sellAmount, appFeeBps: 0, sending: 0n });
      const share = keptShareBps(sellAmount, gas);
      expect(share).toBeLessThanOrEqual(1000);
      expect((sellAmount * BigInt(share)) / 10_000n).toBeGreaterThanOrEqual(gas);
    }
  });
});
