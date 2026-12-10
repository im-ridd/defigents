import type { Amount } from '../amount.ts';
import type { DecimalString } from '../decimal.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { Provider } from '../portfolio/ports.ts';

/**
 * Rewards a wallet earned and has not claimed yet (Fase 2 A6, ADR 0037): the incentives that
 * protocols pay through a distributor (Merkl), read by address.
 */

/** Distributors read by address. */
export const REWARD_SOURCES = ['merkl'] as const;
export type RewardSource = (typeof REWARD_SOURCES)[number];

/** One reward token of a wallet on one network. */
export interface ClaimableReward {
  /** The network it is claimed on. */
  readonly chainId: ChainId;
  /** CAIP-19 of the reward token. */
  readonly assetId: AssetId;
  readonly symbol: string;
  /** In the published distribution and not claimed yet: claimable now. */
  readonly claimable: Amount;
  /** Earned since the last distribution: claimable after the next one. */
  readonly pending: Amount;
  /** The distributor's price of the token; null when it has none. */
  readonly priceUsd: DecimalString | null;
}

/** A rewards distributor read by address. Failures throw. */
export interface RewardClaimsProvider extends Provider {
  readonly source: RewardSource;
  /**
   * The rewards waiting for an address on these networks (EVM only), the ones with nothing left left
   * out; empty when there are none or the address is not one the distributor knows how to read.
   */
  rewards(address: string, chains: readonly ChainId[]): Promise<readonly ClaimableReward[]>;
}
