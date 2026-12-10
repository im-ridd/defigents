import type { AssetId, ChainId } from '../ids/caip.ts';

/**
 * Transaction history of a wallet (Fase 4, ADR 0017). Amounts are exact base units: deltas are
 * signed (`+` entered the wallet, `-` left it), decimals come from the asset metadata.
 */
export interface LedgerMovement {
  readonly assetId: AssetId;
  readonly delta: bigint;
}

/**
 * `reward`, `stake`, `trade` and `other` come from chains that describe their own operations
 * (Steem/Hive: rewards, power up/down, internal market and conversions, account fees). They count
 * in the balances and the earn view, and the activity lists them too (the user's choice of
 * 2026-12-03: every transaction, also those Earn counts).
 */
export type LedgerKind = 'send' | 'receive' | 'swap' | 'contract' | 'failed' | 'reward' | 'stake' | 'trade' | 'other';
export type LedgerStatus = 'success' | 'failed';

export interface LedgerTransaction {
  readonly chainId: ChainId;
  readonly hash: string;
  readonly blockNumber: bigint;
  readonly timestamp: Date;
  readonly status: LedgerStatus;
  /** Net movements of the wallet, one per asset, never zero. The fee is not included. */
  readonly movements: readonly LedgerMovement[];
  /** Fee paid by the wallet, in base units of `feeAsset`; null when someone else sent the transaction. */
  readonly fee: bigint | null;
  readonly feeAsset: AssetId;
  /** The main other party (recipient of a send, sender of a receive, contract called). */
  readonly counterparty: string | null;
  /**
   * The programs the transaction called, on chains where one transaction calls several (Solana),
   * without the ones nearly every transaction calls: the projects the wallet used (Fase 2 A4).
   * Absent where the counterparty already is the contract called.
   */
  readonly programs?: readonly string[] | undefined;
  readonly kind: LedgerKind;
  /**
   * False when part of the native movements could not be read (e.g. value moved by contracts
   * on a network without a source for it): the token movements are still exact.
   */
  readonly complete: boolean;
  /** Adapter that produced the transaction. */
  readonly source: string;
  /**
   * A running total rather than one transaction (e.g. a day of witness rewards, paid every few
   * minutes): stored by adding its movements to those already saved under the same hash.
   */
  readonly accumulate?: boolean | undefined;
}

/** Sums deltas per asset and drops the assets whose net is zero, keeping first-seen order. */
export function netMovements(deltas: readonly LedgerMovement[]): LedgerMovement[] {
  const net = new Map<AssetId, bigint>();
  for (const { assetId, delta } of deltas) net.set(assetId, (net.get(assetId) ?? 0n) + delta);
  return [...net].filter(([, delta]) => delta !== 0n).map(([assetId, delta]) => ({ assetId, delta }));
}

/**
 * Kind of a transaction from its net movements. Protocol-specific kinds (borrow, deposit on a
 * venue...) come later from protocol rules; these are the ones the movements alone decide.
 */
export function classifyTransaction(status: LedgerStatus, movements: readonly LedgerMovement[]): LedgerKind {
  if (status === 'failed') return 'failed';
  const inbound = movements.some((m) => m.delta > 0n);
  const outbound = movements.some((m) => m.delta < 0n);
  if (inbound && outbound) return 'swap';
  if (outbound) return 'send';
  return inbound ? 'receive' : 'contract';
}
