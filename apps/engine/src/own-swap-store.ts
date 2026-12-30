import type {
  AssetId,
  DepositSwapAlert,
  DepositSwapCoin,
  DepositSwapProgress,
  OwnSwap,
  OwnSwapPurpose,
  OwnTransaction,
  OwnTransactionStatus,
  ToldDepositSwap,
} from '@defigents/core';

/** The swaps through addresses of ours (ADR 0063) as they are written down, each inside its workspace. */

export interface OwnSwapRef {
  readonly tenantId: string;
  readonly swapId: string;
}

export interface StoredTransaction extends OwnTransaction {
  readonly id: number;
  /** The very bytes, to send again. */
  readonly signed: string;
}

export interface StoredRun extends OwnSwap {
  /** The id of the swap, and of its ticket at the signer. */
  readonly id: string;
  readonly transactions: readonly StoredTransaction[];
}

export interface StoredOwnSwap extends ToldDepositSwap {
  readonly depositAddress: string;
  readonly recipient: string;
  readonly refundTo: string;
  readonly minBuy: bigint;
  readonly known: DepositSwapProgress;
  readonly run: StoredRun;
  readonly coin: (asset: AssetId) => DepositSwapCoin | undefined;
}

/** A transaction just signed, not sent yet. */
export interface NewTransaction {
  readonly purpose: OwnSwapPurpose;
  readonly provider: string | null;
  readonly amount: bigint;
  readonly fee: bigint;
  readonly before: bigint | null;
  readonly hash: string;
  readonly signed: string;
}

/** What a look leaves behind. */
export interface OwnSwapLook {
  readonly progress: DepositSwapProgress;
  readonly changed: boolean;
  readonly seenAt: Date | null;
  readonly missedAt: Date | null;
  readonly ignored: bigint;
  readonly at: Date;
  readonly nextStepAt: Date | null;
}

/** Why a swap could not go on just now, for the operator to read. */
export interface OwnSwapHitch {
  readonly step: string;
  /** Short and stable; the message tells the rest. */
  readonly reason: string;
  readonly message: string;
}

export interface OwnSwapStore {
  /** The swaps to be moved on now: nobody else gets them for a while. */
  claim(limit: number): Promise<readonly OwnSwapRef[]>;
  read(ref: OwnSwapRef): Promise<StoredOwnSwap | undefined>;
  /**
   * All in one go: where the swap stands, the message that tells it, and the transaction about to be sent. It throws
   * when another one is already on its way: then nothing may be sent. Returns the id of the transaction.
   */
  save(
    ref: OwnSwapRef,
    look: OwnSwapLook,
    alert: DepositSwapAlert | undefined,
    sending: NewTransaction | undefined,
  ): Promise<number | undefined>;
  ended(ref: OwnSwapRef, id: number, status: Exclude<OwnTransactionStatus, 'pending'>, at: Date): Promise<void>;
  /** Nothing could be done now: when to try again. */
  later(ref: OwnSwapRef, at: Date): Promise<void>;
  /** Writes down what held it up; the same reason at the same step is counted, not repeated. */
  note(ref: OwnSwapRef, hitch: OwnSwapHitch, at: Date): Promise<void>;
}
