import type { AssetId } from '../ids/caip.ts';
import type { DepositSwapQuote, DepositSwapRequest } from './quote.ts';

/**
 * Opening a swap with a deposit address (ADR 0056): the service makes the address and answers for what it
 * promised. Kept apart from the quotes, so that whoever only asks prices cannot open one by mistake.
 */

/** Its `sellAmount` is what to send: a little less than asked, where the amount itself names the swap. */
export interface OpenedDepositSwap extends DepositSwapQuote {
  /** Where the user sends `sell`, on its own network. Never one that asks for a memo. */
  readonly depositAddress: string;
  /** The swap's name at the service. */
  readonly reference: string;
  /** The service's whole answer, signature included when there is one: what a dispute is settled with. */
  readonly proof: string;
  /** Until when the address may be shown: a later deposit could miss the service's own deadline. */
  readonly depositBefore: Date;
}

export interface DepositSwapOpener {
  readonly id: string;
  supports(sell: AssetId, buy: AssetId): boolean;
  /** Makes the address. What the service does not take is a `DepositSwapRefusedError`. */
  open(request: DepositSwapRequest): Promise<OpenedDepositSwap>;
}

/** How much less than what the user saw is still the same offer, in basis points: 0.5%. */
export const OPENING_TOLERANCE_BPS = 50;

/** Whether what is offered now is close enough to what the user agreed to, or better. */
export function keepsPromise(seen: bigint, offered: bigint): boolean {
  return offered * 10_000n >= seen * BigInt(10_000 - OPENING_TOLERANCE_BPS);
}
