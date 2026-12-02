import { decimal, type YieldPool, type YieldPoolProvider } from '@defigents/core';

/** Pools smaller than this are left out: too small to suggest, and they would fill the table. */
export const MIN_POOL_TVL_USD = decimal('1000000');

export interface YieldsDependencies {
  readonly provider: YieldPoolProvider;
  /** Replaces the stored pools of a source; returns how many were written. */
  readonly save: (source: string, pools: readonly YieldPool[]) => Promise<number>;
}

/** Reads the yields of DeFi pools again (block 3d); an empty answer keeps the previous reading. */
export async function refreshYields(deps: YieldsDependencies): Promise<number> {
  const pools = await deps.provider.getPools(MIN_POOL_TVL_USD);
  if (pools.length === 0) return 0;
  return deps.save(deps.provider.id, pools);
}
