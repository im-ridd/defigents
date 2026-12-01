import type { Amount } from '../amount.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { ChainFailure } from './model.ts';

/**
 * A position of a wallet (Fase 3): staking, delegations, lending, liquidity. The latest reading,
 * exact base units like the balances.
 */
export type PositionKind = 'staking' | 'lending' | 'liquidity';

/**
 * What a figure of a position is: staked by the wallet, lent to others (still its own), received
 * from others (not its own), rewards not claimed yet, leaving the position (unstaking).
 */
export type PositionRole = 'staked' | 'delegated-out' | 'delegated-in' | 'unclaimed' | 'unstaking';

export interface PositionLine {
  readonly role: PositionRole;
  readonly assetId: AssetId;
  readonly amount: Amount;
}

/** One counterparty of the position, e.g. an account the power is delegated to. */
export interface PositionEntry {
  readonly name: string;
  readonly assetId: AssetId;
  readonly amount: Amount;
}

export interface Position {
  readonly chainId: ChainId;
  /** Stable within the wallet and chain, e.g. `power`. */
  readonly key: string;
  readonly kind: PositionKind;
  /** e.g. `steem-power`. */
  readonly protocol: string;
  readonly label: string;
  readonly lines: readonly PositionLine[];
  readonly entries: readonly PositionEntry[];
  /** The next scheduled change, e.g. the next power down payment. */
  readonly next?: { readonly at: Date; readonly assetId: AssetId; readonly amount: Amount } | undefined;
}

/** Like balances: every requested chain ends up in `covered` (read completely) or `failed`. */
export interface PositionReport {
  readonly positions: readonly Position[];
  readonly covered: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
}
