/**
 * VESTS per native coin at a past block of Steem (Fase 3, block 3a): Steem's power up does not say
 * how many VESTS it bought, and no API gives the chain's ratio at a past block. Known points do:
 * each power down paid in the native coin (VESTS withdrawn, coin deposited) and the chain's
 * current ratio. The ratio moves slowly and smoothly (the vesting fund grows a little with every
 * block), so between two known points a straight line is exact to far below a coin's thousandth.
 */
export interface RatioSample {
  readonly block: number;
  /** VESTS (raw units) for `native` (raw units) at that block. */
  readonly vests: bigint;
  readonly native: bigint;
}

/** Fixed point of the interpolated ratio. */
const SCALE = 10n ** 18n;

const ratioOf = (s: RatioSample): bigint => (s.vests * SCALE) / s.native;

/**
 * VESTS bought with `native` at `block`: interpolated between the known points around it, or the
 * nearest one when the block is outside them (`estimated`: the result may be off by the ratio's
 * drift since that point).
 */
export function vestsAt(
  samples: readonly RatioSample[],
  block: number,
  native: bigint,
): { vests: bigint; estimated: boolean } | undefined {
  const sorted = samples.filter((s) => s.native > 0n).toSorted((a, b) => a.block - b.block);
  const before = sorted.findLast((s) => s.block <= block);
  const after = sorted.find((s) => s.block >= block);
  if (before && after) {
    const span = BigInt(after.block - before.block);
    const low = ratioOf(before);
    const ratio = span === 0n ? low : low + ((ratioOf(after) - low) * BigInt(block - before.block)) / span;
    return { vests: (native * ratio) / SCALE, estimated: false };
  }
  const nearest = before ?? after;
  return nearest ? { vests: (native * ratioOf(nearest)) / SCALE, estimated: true } : undefined;
}
