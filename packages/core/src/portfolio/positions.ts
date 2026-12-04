import type { Amount } from '../amount.ts';
import type { DecimalString } from '../decimal.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { ChainFailure } from './model.ts';

/**
 * A position of a wallet (Fase 3): staking, delegations, lending, liquidity. The latest reading,
 * exact base units like the balances.
 */
export type PositionKind = 'staking' | 'lending' | 'liquidity';

/**
 * What a figure of a position is: staked by the wallet, lent to others (still its own), received
 * from others (not its own), rewards not claimed yet, leaving the position (unstaking), deposited
 * in a protocol (supplied), owed to it (borrowed).
 */
export type PositionRole =
  'staked' | 'delegated-out' | 'delegated-in' | 'unclaimed' | 'unstaking' | 'supplied' | 'borrowed';

/** Health of a loan, read from the protocol (Aave v3: `getUserAccountData`). */
export interface PositionHealth {
  /** Health factor (18 decimals); below 1 the position can be liquidated. Undefined without debt. */
  readonly factor?: Amount | undefined;
  /** Collateral and debt in USD as the protocol counts them. */
  readonly collateralUsd: Amount;
  readonly debtUsd: Amount;
}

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
  /**
   * The yearly rate this counterparty pays, in percent, when the source gives it (a TON nominator
   * pool's APY): the position's rate where no pool of the yields has one.
   */
  readonly apr?: DecimalString | undefined;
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
  readonly health?: PositionHealth | undefined;
}

/** Like balances: every requested chain ends up in `covered` (read completely) or `failed`. */
export interface PositionReport {
  readonly positions: readonly Position[];
  readonly covered: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
}
