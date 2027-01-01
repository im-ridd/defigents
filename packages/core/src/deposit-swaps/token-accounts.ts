import type { UnsignedTransfer } from '../agents/transfers.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { ChainScopedProvider } from '../portfolio/ports.ts';

/**
 * Where each token of a wallet lives in an account of its own (Solana): the network keeps a rent for it, which comes
 * back when the account is closed. An address of ours is used once, so nothing may be left in them (plan S-3h).
 */

/** Base units of the network's own coin. */
export interface AccountRents {
  /** The least an account that exists may hold. */
  readonly least: bigint;
  /** What a token account holds, in the token program that asks for more. */
  readonly token: bigint;
}

export interface TokenAccountOpening {
  readonly chain: ChainId;
  readonly asset: AssetId;
  /** Whose tokens it will hold. */
  readonly owner: string;
}

export interface EmptyingDraft {
  readonly chain: ChainId;
  readonly from: string;
  readonly to: string;
  /** Of the coin it already holds; the rents of what is closed always go with it. */
  readonly amount: bigint | 'max';
}

export interface TokenAccountProvider extends ChainScopedProvider {
  rents(chain: ChainId): Promise<AccountRents>;
  /** What opening it takes, in base units of the network's own coin; zero when it is there, or none is needed. */
  openingCost(opening: TokenAccountOpening): Promise<bigint>;
  /** `payer` opens it and pays its rent, which is the `amount`. */
  prepareOpening(opening: TokenAccountOpening & { readonly payer: string }): Promise<UnsignedTransfer>;
  /** Closes the token accounts of `from` that are empty, and sends their rent away with its coin in one transaction. */
  prepareEmptying(draft: EmptyingDraft): Promise<UnsignedTransfer>;
}
