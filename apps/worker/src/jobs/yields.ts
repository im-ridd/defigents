import {
  decimal,
  type DecimalString,
  type IncentiveCampaign,
  type IncentiveProvider,
  type ProtocolInfo,
  type ProtocolInfoProvider,
  type YieldPool,
  type YieldPoolProvider,
} from '@defigents/core';

/** Pools smaller than this are left out: too small to suggest, and they would fill the table. */
export const MIN_POOL_TVL_USD = decimal('1000000');
/** Protocols smaller than this are left out (the suggestions need at least 10 million). */
export const MIN_PROTOCOL_TVL_USD = decimal('1000000');

interface Source<T> {
  readonly id: string;
  read(minTvlUsd: DecimalString): Promise<readonly T[]>;
}

/**
 * Reads reference data again, each provider on its own: an empty answer or a failure keeps that
 * provider's previous reading. A failure still fails the job (after the others are saved).
 */
async function refreshEach<T>(
  sources: readonly Source<T>[],
  minTvlUsd: DecimalString,
  save: (source: string, items: readonly T[]) => Promise<number>,
): Promise<number> {
  const refreshOne = async (source: Source<T>): Promise<number> => {
    const items = await source.read(minTvlUsd);
    return items.length === 0 ? 0 : save(source.id, items);
  };
  const results = await Promise.allSettled(sources.map(refreshOne));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return results.reduce((total, r) => total + (r.status === 'fulfilled' ? r.value : 0), 0);
}

export interface YieldsDependencies {
  readonly providers: readonly YieldPoolProvider[];
  /** Replaces the stored pools of a source; returns how many were written. */
  readonly save: (source: string, pools: readonly YieldPool[]) => Promise<number>;
}

/** Yields of DeFi pools (blocks 3d and 3e). */
export function refreshYields(deps: YieldsDependencies): Promise<number> {
  const sources = deps.providers.map((p) => ({ id: p.id, read: (min: DecimalString) => p.getPools(min) }));
  return refreshEach(sources, MIN_POOL_TVL_USD, deps.save);
}

export interface CampaignsDependencies {
  readonly providers: readonly IncentiveProvider[];
  /** Replaces the stored campaigns of a source; returns how many were written. */
  readonly save: (source: string, campaigns: readonly IncentiveCampaign[]) => Promise<number>;
}

/** Incentive campaigns paid in tokens (block 3h), from $1 million of deposits. */
export function refreshCampaigns(deps: CampaignsDependencies): Promise<number> {
  const sources = deps.providers.map((p) => ({ id: p.id, read: (min: DecimalString) => p.getCampaigns(min) }));
  return refreshEach(sources, MIN_POOL_TVL_USD, deps.save);
}

export interface ProtocolsDependencies {
  readonly providers: readonly ProtocolInfoProvider[];
  /** Replaces the stored protocols of a source; returns how many were written. */
  readonly save: (source: string, protocols: readonly ProtocolInfo[]) => Promise<number>;
}

/** Facts about DeFi protocols, for the risk tiers of the suggestions (block 3e-2, ADR 0020). */
export function refreshProtocols(deps: ProtocolsDependencies): Promise<number> {
  const sources = deps.providers.map((p) => ({ id: p.id, read: (min: DecimalString) => p.getProtocols(min) }));
  return refreshEach(sources, MIN_PROTOCOL_TVL_USD, deps.save);
}
