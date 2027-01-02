import { MAX_SWAP_KEEP_BPS } from './comparison.ts';

/**
 * What stays with us of a deposit to an address of ours (ADR 0063): the gas we put forward, and our fee. Both are
 * already out of the price the user is shown. They leave in the coin of the deposit, once the swap went through.
 */
export interface OwnSwapKeep {
  /** Base units of the coin sent. */
  readonly gas: bigint;
  readonly fee: bigint;
  /** The fee is worth a transaction of its own, to the operator's wallet; otherwise it leaves with the gas. */
  readonly feeApart: boolean;
}

const BPS = 10_000n;
/** Below this many times what sending it costs, everything is swapped instead. */
const WORTH_TIMES = 2n;
const NOTHING: OwnSwapKeep = { gas: 0n, fee: 0n, feeApart: false };

export interface OwnSwapKeepTerms {
  /** Base units of the coin sent, for all of them. */
  readonly sellAmount: bigint;
  /** The gas we put forward. */
  readonly gas: bigint;
  readonly appFeeBps: number;
  /** What it costs to send our part away. */
  readonly sending: bigint;
}

/** The signer lets no more than `MAX_SWAP_KEEP_BPS` go: of what is over, the gas is the part we lose. */
export function ownSwapKeep({ sellAmount, gas, appFeeBps, sending }: OwnSwapKeepTerms): OwnSwapKeep {
  const fee = (sellAmount * BigInt(appFeeBps)) / BPS;
  const room = (sellAmount * BigInt(MAX_SWAP_KEEP_BPS - appFeeBps)) / BPS;
  const back = gas < room ? gas : room;
  const least = WORTH_TIMES * sending;
  if (back + fee < least) return NOTHING;
  return { gas: back, fee, feeApart: fee > 0n && fee >= least && (back === 0n || back >= least) };
}

/** The least share of what is sold, in basis points, that lets `kept` go. */
export const keptShareBps = (sellAmount: bigint, kept: bigint): number =>
  Number((kept * BPS + sellAmount - 1n) / sellAmount);
