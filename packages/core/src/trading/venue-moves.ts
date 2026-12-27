/**
 * USDC on its way to a venue or back (ADR 0052): the chain or the venue took it, and it shows on the
 * other side some time later. This says which of the amounts that came in is the one awaited.
 */

/** An amount that came in: credited by the venue, or paid to the wallet on chain. */
export interface VenueArrival {
  /** What tells it from the others: a transaction hash, or the moment of the credit. */
  readonly key: string;
  readonly at: Date;
  /** Base units of USDC. */
  readonly amount: bigint;
}

export interface AwaitedMove {
  /** Base units of USDC that left the other side. */
  readonly amount: bigint;
  readonly sentAt: Date;
  /** Keys of the arrivals that already ended another move of the same wallet. */
  readonly claimed: ReadonlySet<string>;
}

/** What a venue may keep on the way: 1 USDC of a withdrawal today, on both venues. */
const MOST_KEPT = 2_000_000n;
/** Our clock and the other side's may differ by a few seconds, and some tell their times in whole seconds. */
const CLOCK_SKEW_MS = 10_000;

/** From when on what comes in may be the move that left at `sentAt`. */
export function arrivalsSince(sentAt: Date): Date {
  return new Date(sentAt.getTime() - CLOCK_SKEW_MS);
}

/** The first arrival after the move left that is worth it, or as much less as a venue keeps. */
export function arrivalOf(move: AwaitedMove, arrivals: readonly VenueArrival[]): VenueArrival | undefined {
  const earliest = arrivalsSince(move.sentAt);
  return arrivals
    .filter((a) => a.at >= earliest && !move.claimed.has(a.key))
    .filter((a) => a.amount > 0n && a.amount <= move.amount && move.amount - a.amount <= MOST_KEPT)
    .toSorted((a, b) => a.at.getTime() - b.at.getTime())[0];
}
