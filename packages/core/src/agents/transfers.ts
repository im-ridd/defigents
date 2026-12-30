import { DomainError } from '../errors.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { ChainScopedProvider } from '../portfolio/ports.ts';

/**
 * Transfers of managed wallets (Agents 2, ADR 0039): the capability that builds an unsigned transfer,
 * broadcasts it once signed and follows it on-chain. Adapters never sign: the signer does, after
 * checking the transaction on its own.
 */

/** What the user asked: `max` sends everything the wallet can (for the chain's coin, less the fee). */
export interface TransferDraft {
  readonly chain: ChainId;
  readonly asset: AssetId;
  /** Sender, as the family writes it (lowercase EVM address, base58 Solana address). */
  readonly from: string;
  readonly to: string;
  readonly amount: bigint | 'max';
}

/** A transfer ready for the signer, already simulated against the chain. */
export interface UnsignedTransfer {
  readonly chain: ChainId;
  readonly asset: AssetId;
  /** Base units actually sent (`max` resolved). */
  readonly amount: bigint;
  /** Expected cost in the chain's coin, base units: the network fee, plus any account the transfer opens. */
  readonly fee: bigint;
  /** The most it can cost: what the transaction allows (EVM: gas limit × max fee per gas). */
  readonly maxFee: bigint;
  /** Unsigned transaction: `0x` hex (EVM) or base64 message (Solana). */
  readonly transaction: string;
}

/** `pending`: not final yet (or not seen); `dropped`: will never land (expired or replaced). */
export type TransferStatus = 'pending' | 'confirmed' | 'failed' | 'dropped';

export interface TransferProvider extends ChainScopedProvider {
  /** Builds and simulates the transfer; a transfer that cannot happen is a `TransferRefusedError`. */
  prepare(draft: TransferDraft): Promise<UnsignedTransfer>;
  /**
   * Sends signed bytes (`0x` hex or base64, as the signer returns them) and returns the hash or
   * signature. A transfer the chain refuses is a `TransferRefusedError`; an outage is any other error.
   */
  broadcast(chain: ChainId, signed: string): Promise<string>;
  /** Where a sent transfer stands; `sentAt` lets an adapter tell "not yet seen" from "expired". */
  status(chain: ChainId, hash: string, sentAt: Date): Promise<TransferStatus>;
}

/** What a transaction really cost, once it is in a block. */
export interface TransactionCostReader extends ChainScopedProvider {
  /** Base units of the coin that pays the network; undefined when it is not (yet) in a block this node knows. */
  paidFor(chain: ChainId, hash: string): Promise<bigint | undefined>;
}

export type TransferRefusal =
  /** The chain, the coin or the token cannot be sent from here. */
  | 'unsupported'
  /** Not enough of the asset, or of the coin for the fee. */
  | 'insufficient-funds'
  /** The chain says it would fail (simulation, or the node refused the signed transaction). */
  | 'rejected';

/** A transfer that cannot happen as asked: the user's concern, unlike an outage. */
export class TransferRefusedError extends DomainError {
  readonly code = 'TRANSFER_REFUSED';
  readonly reason: TransferRefusal;

  constructor(reason: TransferRefusal, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}
