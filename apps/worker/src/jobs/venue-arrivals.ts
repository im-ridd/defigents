import {
  arrivalOf,
  arrivalsSince,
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
import type { WalletRef } from '../store.ts';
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
  /**
   * Known already: on some venues (Imperial) the wallet's own transaction moves the USDC from one side
   * to the other, so once it is final there is nothing left to look for.
   */
  readonly arrival?: VenueArrival | undefined;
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
  /**
   * The balances of a chain moved and its history is to be read in a while: reads it now, too. False
   * when no reading was waiting.
   */
  readonly readHistoryNow: (ref: WalletRef, chain: ChainId) => Promise<boolean>;
  /** Schedules the next look. */
  readonly scheduleArrival: (data: TrackTransferData, delayMs: number) => Promise<void>;
}

/** Some moves are over with their transaction, and some venues credit in seconds: the first looks come early. */
export const FIRST_ARRIVAL_LOOK_MS = 2000;
const SECOND_LOOK_MS = 8000;
/** On Pacifica a look costs a tenth of what may be asked in a minute. */
const LOOK_EVERY_MS = 20_000;
/** The wallet's balance moved: its history, which tells the payment, is read in a few seconds. */
const LOOK_SOON_MS = 6000;
/** Twenty minutes of close looks (the slowest of 59 withdrawals from Hyperliquid took 17), then rare ones. */
const CLOSE_LOOKS = 60;
const RARE_LOOK_MS = 5 * 60_000;
/** About four hours in all; past them the move stays as it is. */
const MAX_LOOKS = CLOSE_LOOKS + 45;

export function arrivalDelay(round: number): number {
  if (round <= 1) return SECOND_LOOK_MS;
  return round < CLOSE_LOOKS ? LOOK_EVERY_MS : RARE_LOOK_MS;
}

/** One look for a move that has not arrived: found, it is recorded; otherwise the next look is scheduled. */
export async function trackArrival(deps: VenueArrivalDeps, data: unknown): Promise<'arrived' | 'awaited' | undefined> {
  const request = trackTransferData.parse(data);
  const ref = { tenantId: request.tenantId, operationId: request.operationId };
  const move = await deps.moves.awaiting(ref);
  if (!move) return undefined;
  const seen = move.arrival ? { arrival: move.arrival, soon: false } : await lookFor(deps, ref, move);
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
    const credits = await accounts.deposits(move.account, arrivalsSince(move.sentAt));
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

/**
 * The payment may be in the stored history already: the page open on the wallet looks at it, too. The
 * history follows the balance by a minute: here someone is waiting for it, so it is read at once.
 */
async function paid(deps: VenueArrivalDeps, ref: OperationRef, move: AwaitedOperation): Promise<Seen> {
  const arrival = arrivalOf(move, await deps.moves.received(ref, move));
  if (arrival || move.readers.length === 0) return { arrival, soon: false };
  const look = await deps.liveWallets.look({ tenantId: ref.tenantId, walletIds: [...move.readers], full: false });
  const reading = await Promise.all(
    move.readers.map((walletId) => deps.readHistoryNow({ tenantId: ref.tenantId, walletId }, move.chain)),
  );
  return { soon: look.changed || reading.includes(true) };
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
