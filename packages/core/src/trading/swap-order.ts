/**
 * A swap of a managed wallet as the engine carries it out (Agents 3-8, ADR 0042): written by the API
 * with its one-time mandate, then approval (EVM tokens) → fresh quote → signature → broadcast →
 * confirmation. One swap at a time per wallet and chain: the nonce is the chain's.
 */

export const SWAP_ORDER_STATUSES = [
  /** Waiting for its route (and, before it, for an approval to be signed). */
  'pending',
  /** The token's approval was sent: the swap waits for it to be confirmed. */
  'approving',
  /** The swap was signed and sent: its hash is known. */
  'sent',
  'confirmed',
  /** Refused, or failed on-chain; `reason` says why. */
  'failed',
  'cancelled',
  /** Not done before its mandate expired. */
  'expired',
] as const;
export type SwapOrderStatus = (typeof SWAP_ORDER_STATUSES)[number];

export const LIVE_SWAP_STATUSES: readonly SwapOrderStatus[] = ['pending', 'approving', 'sent'];

/** A swap the user can still cancel: nothing of it is on its way to the chain. */
export function swapCancellable(status: SwapOrderStatus): boolean {
  return status === 'pending' || status === 'approving';
}
