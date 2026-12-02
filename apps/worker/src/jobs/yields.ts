import { decimal, type YieldPool, type YieldPoolProvider } from '@defigents/core';

/** Pools smaller than this are left out: too small to suggest, and they would fill the table. */
export const MIN_POOL_TVL_USD = decimal('1000000');

export interface YieldsDependencies {
  readonly providers: readonly YieldPoolProvider[];
  /** Replaces the stored pools of a source; returns how many were written. */
  readonly save: (source: string, pools: readonly YieldPool[]) => Promise<number>;
}

async function refreshOne(provider: YieldPoolProvider, deps: YieldsDependencies): Promise<number> {
  const pools = await provider.getPools(MIN_POOL_TVL_USD);
  return pools.length === 0 ? 0 : deps.save(provider.id, pools);
}

/**
 * Reads the yields again (block 3d), each provider on its own: an empty answer or a failure keeps
 * that provider's previous reading. A failure still fails the job (after the others are saved).
 */
export async function refreshYields(deps: YieldsDependencies): Promise<number> {
  const results = await Promise.allSettled(deps.providers.map((p) => refreshOne(p, deps)));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return results.reduce((total, r) => total + (r.status === 'fulfilled' ? r.value : 0), 0);
}
