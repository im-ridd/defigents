import {
  arrivalOf,
  parseUnits,
  venueDepositRoute,
  type AssetId,
  type AwaitedMove,
  type ChainId,
  type VenueAccounts,
  type VenueArrival,
  type VenueCredit,
} from '@defigents/core';
import { trackTransferData, type TrackTransferData } from '@defigents/jobs';
import { errorText, log } from '../log.ts';
import type { LiveWallets } from './live-wallets.ts';
import type { OperationRef } from './transfer-jobs.ts';

/**
 * USDC between a managed wallet and a venue, until it shows on the other side (ADR 0052). A deposit is
 * final on chain before the venue credits it, and a withdrawal is accepted minutes before the venue
 * pays it: here the worker looks for the credit, or for the payment in the wallet, and records it.
 */

/** A deposit that left the wallet, or a withdrawal the venue took or may have taken, not seen arriving yet. */
export interface AwaitedOperation extends AwaitedMove {
  readonly kind: 'venue-deposit' | 'venue-withdraw';
  readonly venue: ChainId;
  /** The chain the USDC moves on, and USDC there. */
  readonly chain: ChainId;
  readonly asset: AssetId;
  /** The wallet's address on that chain: its account on the venue, too. */
  readonly account: string;
  /** The read wallets of that address. */
  readonly readers: readonly string[];
}

export interface VenueMoveStore {
  /** Undefined once it arrived, or when nothing left. */
  awaiting(ref: OperationRef): Promise<AwaitedOperation | undefined>;
  /** What the wallet received of the asset on chain since the move left, in its stored history. */
  received(ref: OperationRef, move: AwaitedOperation): Promise<readonly VenueArrival[]>;
  /** Records the arrival and tells the members. */
  arrived(ref: OperationRef, move: AwaitedOperation, arrival: VenueArrival): Promise<void>;
  /** Tells the members, once, that it takes longer than it should. */
  late(ref: OperationRef): Promise<void>;
}

export interface VenueArrivalDeps {
  readonly moves: VenueMoveStore;
  /** One adapter per venue and network. */
  readonly venueAccounts: readonly VenueAccounts[];
  readonly liveWallets: Pick<LiveWallets, 'look'>;
  /** Schedules the next look. */
  readonly scheduleArrival: (data: TrackTransferData, delayMs: number) => Promise<void>;
}

/** Venues credit a deposit within a minute or so: the first look comes early. */
export const FIRST_ARRIVAL_LOOK_MS = 10_000;
const LOOK_EVERY_MS = 20_000;
/** The wallet's balance moved: its history, which tells the payment, is read in a few seconds. */
const LOOK_SOON_MS = 6000;
/** Twenty minutes of close looks (the slowest of 59 withdrawals from Hyperliquid took 17), then rare ones. */
const CLOSE_LOOKS = 60;
const RARE_LOOK_MS = 5 * 60_000;
/** About four hours in all; past them the move stays as it is. */
const MAX_LOOKS = CLOSE_LOOKS + 45;

export function arrivalDelay(round: number): number {
  return round < CLOSE_LOOKS ? LOOK_EVERY_MS : RARE_LOOK_MS;
}

/** One look for a move that has not arrived: found, it is recorded; otherwise the next look is scheduled. */
export async function trackArrival(deps: VenueArrivalDeps, data: unknown): Promise<'arrived' | 'awaited' | undefined> {
  const request = trackTransferData.parse(data);
  const ref = { tenantId: request.tenantId, operationId: request.operationId };
  const move = await deps.moves.awaiting(ref);
  if (!move) return undefined;
  const seen = await lookFor(deps, ref, move);
  if (seen.arrival) {
    await deps.moves.arrived(ref, move, seen.arrival);
    log.info('venue move arrived', { kind: move.kind, chain: move.chain, seconds: secondsOf(move, seen.arrival) });
    await readAgain(deps, ref, move);
    return 'arrived';
  }
  const round = request.round + 1;
  if (round === CLOSE_LOOKS) await deps.moves.late(ref);
  if (round < MAX_LOOKS) {
    await deps.scheduleArrival({ ...request, round }, seen.soon ? LOOK_SOON_MS : arrivalDelay(round));
  }
  return 'awaited';
}

interface Seen {
  readonly arrival?: VenueArrival | undefined;
  /** Something came in: it is worth looking again at once. */
  readonly soon: boolean;
}

/** A venue or a chain that does not answer now is asked again at the next look. */
async function lookFor(deps: VenueArrivalDeps, ref: OperationRef, move: AwaitedOperation): Promise<Seen> {
  try {
    return move.kind === 'venue-deposit' ? await credited(deps, move) : await paid(deps, ref, move);
  } catch (error) {
    log.warn('venue move: not looked at this time', { kind: move.kind, chain: move.chain, error: errorText(error) });
    return { soon: false };
  }
}

async function credited(deps: VenueArrivalDeps, move: AwaitedOperation): Promise<Seen> {
  for (const accounts of deps.venueAccounts) {
    const route = venueDepositRoute(accounts.venue, accounts.network);
    if (accounts.venue !== move.venue || route?.chain !== move.chain) continue;
    const credits = await accounts.deposits(move.account, move.sentAt);
    return {
      arrival: arrivalOf(
        move,
        credits.map((c) => creditArrival(c, route.decimals)),
      ),
      soon: false,
    };
  }
  throw new Error(`${move.venue} takes no deposits on ${move.chain}`);
}

/** The venue gives no id of ours: a credit is told by its moment. */
function creditArrival(credit: VenueCredit, decimals: number): VenueArrival {
  return { key: credit.at.toISOString(), at: credit.at, amount: parseUnits(credit.amount, decimals).raw };
}

/** The payment may be in the stored history already: the page open on the wallet looks at it, too. */
async function paid(deps: VenueArrivalDeps, ref: OperationRef, move: AwaitedOperation): Promise<Seen> {
  const arrival = arrivalOf(move, await deps.moves.received(ref, move));
  if (arrival || move.readers.length === 0) return { arrival, soon: false };
  const look = await deps.liveWallets.look({ tenantId: ref.tenantId, walletIds: [...move.readers], full: false });
  return { soon: look.changed };
}

/** The wallet and its account on the venue are read whole: the money is counted once, where it is now. */
async function readAgain(deps: VenueArrivalDeps, ref: OperationRef, move: AwaitedOperation): Promise<void> {
  if (move.readers.length === 0) return;
  await deps.liveWallets
    .look({ tenantId: ref.tenantId, walletIds: [...move.readers], full: true })
    .catch((error: unknown) => {
      log.warn('venue move: wallet not read again', { error: errorText(error) });
    });
}

function secondsOf(move: AwaitedMove, arrival: VenueArrival): number {
  return Math.round((arrival.at.getTime() - move.sentAt.getTime()) / 1000);
}
