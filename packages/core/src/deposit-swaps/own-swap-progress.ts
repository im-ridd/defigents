import { OWN_SWAP_SOLANA, type OwnSwap, type OwnSwapPurpose, type OwnTransaction } from './own-swap.ts';
import type { DepositSwapProgress, DepositSwapStage, DepositSwapTrouble } from './progress.ts';

/** Where a swap through an address of ours stands after a look, for the page and the messages (ADR 0063). */
export interface OwnSwapNow {
  readonly stage: DepositSwapStage;
  /** Why it goes back; null leaves what was already said. */
  readonly trouble: DepositSwapTrouble | null;
  /** What the address holds of the coin sent; undefined when it was not read. */
  readonly held: bigint | undefined;
  /** What reached the recipient, where only their balance tells it. */
  readonly delivered: bigint | null;
}

/** What came to its end stays so; only a deposit that nobody expected any more starts again. */
function stageAfter(known: DepositSwapStage, next: DepositSwapStage): DepositSwapStage {
  if (known === 'delivered' || known === 'refunded') return known;
  // Lost from sight for a moment, or left there because it is worth nothing.
  if (next === 'waiting' && known !== 'expired') return known;
  return next;
}

const confirmedOf = (swap: OwnSwap, purpose: OwnSwapPurpose): readonly OwnTransaction[] =>
  swap.transactions.filter((t) => t.purpose === purpose && t.status === 'confirmed');

const larger = (a: bigint | null, b: bigint | undefined): bigint | null => {
  if (b === undefined || b === 0n) return a;
  return a === null || b > a ? b : a;
};

export function ownSwapProgress(swap: OwnSwap, known: DepositSwapProgress, now: OwnSwapNow): DepositSwapProgress {
  const [swapped, refunds] = [confirmedOf(swap, 'swap'), confirmedOf(swap, 'refund')];
  const isSolana = swap.chain === OWN_SWAP_SOLANA;
  const payouts = isSolana ? confirmedOf(swap, 'deliver') : swapped;
  const delivered = isSolana ? (payouts.at(-1)?.amount ?? null) : now.delivered;
  const untouched = swapped.length === 0 && refunds.length === 0;
  return {
    stage: stageAfter(known.stage, now.stage),
    received: untouched ? larger(known.received, now.held) : known.received,
    refunded: refunds.length === 0 ? null : refunds.reduce((sum, { amount }) => sum + amount, 0n),
    delivered: delivered ?? known.delivered,
    depositTx: known.depositTx,
    payoutTx: payouts.at(-1)?.hash ?? null,
    refundTx: refunds.at(-1)?.hash ?? null,
    trouble: now.trouble ?? known.trouble,
  };
}
