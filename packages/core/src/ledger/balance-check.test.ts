import { describe, expect, it } from 'vitest';
import { findBalanceGaps, type BlockFlow } from './balance-check.ts';

/** A chain where the balance changes by `changes[block]` at each listed block. */
function chain(changes: Record<number, bigint>): {
  balanceAt: (block: bigint) => Promise<bigint>;
  reads: () => number;
} {
  let reads = 0;
  return {
    balanceAt: (block) => {
      reads++;
      let balance = 0n;
      for (const [at, delta] of Object.entries(changes)) if (BigInt(at) <= block) balance += delta;
      return Promise.resolve(balance);
    },
    reads: () => reads,
  };
}

const start = { block: -1n, balance: 0n };

describe('findBalanceGaps', () => {
  it('finds nothing when the stored flows explain every block', async () => {
    const rpc = chain({ 100: 50n, 200: -20n });
    const flows: BlockFlow[] = [
      { block: 100n, delta: 50n },
      { block: 200n, delta: -20n },
    ];
    const result = await findBalanceGaps({ from: start, flows, to: 1000n, ...rpc, maxReads: 100 });
    expect(result).toEqual({ gaps: [], checkpoint: { block: 1000n, balance: 30n }, done: true });
  });

  it('locates changes between flows, before the first one and after the last one, to their block', async () => {
    // Funded by a bridge at block 37 (no transaction listed), later another inflow at 777.
    const rpc = chain({ 37: 9n, 100: 50n, 150: 4n, 200: -20n, 777: 1n });
    const flows: BlockFlow[] = [
      { block: 100n, delta: 50n },
      { block: 200n, delta: -20n },
    ];
    const result = await findBalanceGaps({ from: start, flows, to: 1000n, ...rpc, maxReads: 200 });
    expect(result.gaps).toEqual([
      { block: 37n, delta: 9n },
      { block: 150n, delta: 4n },
      { block: 777n, delta: 1n },
    ]);
    expect(result.checkpoint).toEqual({ block: 1000n, balance: 44n });
  });

  it('reports a wrong change across a block as a gap in that block', async () => {
    // The stored flow missed 3 units that arrived in the same block.
    const rpc = chain({ 100: 53n });
    const result = await findBalanceGaps({
      from: start,
      flows: [{ block: 100n, delta: 50n }],
      to: 120n,
      ...rpc,
      maxReads: 10,
    });
    expect(result.gaps).toEqual([{ block: 100n, delta: 3n }]);
  });

  it('stops within its budget and resumes from the checkpoint', async () => {
    const rpc = chain({ 37: 9n, 100: 50n });
    const flows: BlockFlow[] = [{ block: 100n, delta: 50n }];
    const first = await findBalanceGaps({ from: start, flows, to: 1000n, ...rpc, maxReads: 3 });
    expect(first.done).toBe(false);
    const rest = await findBalanceGaps({ from: first.checkpoint, flows, to: 1000n, ...rpc, maxReads: 100 });
    expect(rest.done).toBe(true);
    expect([...first.gaps, ...rest.gaps]).toEqual([{ block: 37n, delta: 9n }]);
    expect(rest.checkpoint).toEqual({ block: 1000n, balance: 59n });
  });

  it('costs one read when nothing happened since the last check', async () => {
    const rpc = chain({ 100: 50n });
    const result = await findBalanceGaps({
      from: { block: 500n, balance: 50n },
      flows: [],
      to: 900n,
      ...rpc,
      maxReads: 10,
    });
    expect(result).toEqual({ gaps: [], checkpoint: { block: 900n, balance: 50n }, done: true });
    expect(rpc.reads()).toBe(1);
  });
});
