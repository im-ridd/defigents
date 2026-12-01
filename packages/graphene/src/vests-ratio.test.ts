import { describe, expect, it } from 'vitest';
import { vestsAt } from './vests-ratio.ts';

const at = (block: number, perNative: bigint) => ({ block, vests: perNative * 1000n, native: 1000n });

describe('vestsAt', () => {
  it('interpolates between the points around the block', () => {
    expect(vestsAt([at(100, 2000n), at(300, 2200n)], 200, 1000n)).toEqual({ vests: 2_100_000n, estimated: false });
  });

  it('uses the nearest point outside them, as an estimate', () => {
    expect(vestsAt([at(100, 2000n), at(300, 2200n)], 50, 1000n)).toEqual({ vests: 2_000_000n, estimated: true });
    expect(vestsAt([], 50, 1000n)).toBeUndefined();
  });
});
