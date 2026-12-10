import type { ChainId, ClaimableReward, RewardClaimsProvider, RewardSource } from '@defigents/core';

/** A workspace wallet whose rewards are read (an EVM one). */
export interface RewardTarget {
  readonly tenantId: string;
  readonly walletId: string;
  readonly address: string;
}

export interface RewardStore {
  /** Of every workspace, the EVM wallets. */
  targets(): Promise<RewardTarget[]>;
  /** Replaces what the wallet has waiting from this source with what was just read. */
  save(target: RewardTarget, source: RewardSource, rewards: readonly ClaimableReward[]): Promise<void>;
}

export interface RewardDependencies {
  readonly providers: readonly RewardClaimsProvider[];
  readonly store: RewardStore;
  /** The networks asked: our EVM networks. */
  readonly chains: readonly ChainId[];
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/**
 * The rewards waiting for every workspace's EVM wallets (Fase 2 A6), source by source. A wallet
 * that fails keeps what was read before and does not stop the others; the first failure fails the
 * job at the end. Returns the wallets read.
 */
export async function refreshRewards(deps: RewardDependencies): Promise<number> {
  let read = 0;
  let failure: Error | undefined;
  for (const target of await deps.store.targets()) {
    for (const provider of deps.providers) {
      try {
        await deps.store.save(target, provider.source, await provider.rewards(target.address, deps.chains));
        read += 1;
      } catch (error) {
        failure ??= asError(error);
      }
    }
  }
  if (failure !== undefined) throw failure;
  return read;
}
