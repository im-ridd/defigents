import type { AgentOperationView } from '@defigents/api-contract';
import { fromBaseUnits, operationStatus, type OperationStatusView } from './agents-send.ts';
import { formatAmount } from './format.ts';
import { venueOfOperation, type MoneyVenue } from './venues.ts';

/**
 * USDC between a managed wallet and a venue (ADR 0052): the chain or the venue takes it at once, and it
 * shows on the other side some time later. The wallet's page tells it in one line, which goes away by
 * itself. Pure: the components draw what this says.
 */

const USDC_DECIMALS = 6;
const MINUTE_MS = 60_000;
/** The worker follows an operation this long; past it, only what is known is said. */
const FOLLOWED_MS = 4 * 60 * MINUTE_MS;
/** Past this a move takes longer than usual: nine in ten from Hyperliquid take under seven minutes. */
const LATE_MS = 10 * MINUTE_MS;
/** How long the line of a move that arrived stays, and of one that did not: that one is to be read. */
const SHOWN_AFTER_MS = 30_000;
const FAILURE_SHOWN_MS = 5 * MINUTE_MS;

/** What happens to some money, in one line. */
export interface StatusLine {
  readonly id: string;
  /** `warn`: it is still awaited, and something is not as usual. */
  readonly state: 'busy' | 'done' | 'warn' | 'failed';
  readonly text: string;
}

export interface VenueMoveLine extends StatusLine {
  /** The asset a withdrawal brings into the wallet: its arrival needs no line of its own. */
  readonly brings: string | null;
}

const elapsed = (since: string, now: number): number => now - Date.parse(since);

/** It left, and it has not been seen on the other side yet. */
export function onItsWay(o: AgentOperationView, now: number = Date.now()): boolean {
  if (o.kind === 'transfer' || o.sentAt === null || o.arrivedAt !== null) return false;
  return (o.status === 'sent' || o.status === 'confirmed') && elapsed(o.sentAt, now) < FOLLOWED_MS;
}

/** The wallet's own transaction moves the money: not so a withdrawal the venue pays with one of its own. */
function byWallet(o: AgentOperationView): boolean {
  return o.kind !== 'venue-withdraw' || venueOfOperation(o)?.withdrawal === 'transaction';
}

/** How many more times an operation can change: zero once nothing is awaited. */
export function changesLeft(o: AgentOperationView, now: number = Date.now()): number {
  const awaited = onItsWay(o, now) ? 1 : 0;
  // The transaction that pays a withdrawal is the venue's: there is none of ours to confirm.
  const ours = byWallet(o) || o.status === 'preparing';
  const open = ours && !operationStatus(o.status).done && elapsed(o.createdAt, now) < FOLLOWED_MS;
  return awaited + (open ? 1 : 0);
}

const badge = (label: string, tone: OperationStatusView['tone'], done: boolean): OperationStatusView => ({
  label,
  tone,
  done,
});

/** How an operation is shown in a list: a move to or from a venue ends when it arrives. */
export function moveStatus(o: AgentOperationView, now: number = Date.now()): OperationStatusView {
  const plain = operationStatus(o.status);
  const deposit = o.kind === 'venue-deposit';
  if (o.kind === 'transfer' || o.status === 'preparing' || o.status === 'failed' || o.status === 'dropped')
    return plain;
  if (o.arrivedAt !== null) return badge(deposit ? 'Credited' : 'Arrived', 'good', true);
  if (!onItsWay(o, now)) return o.status === 'sent' && !byWallet(o) ? badge('No answer', 'neutral', true) : plain;
  if (o.status === 'sent') return byWallet(o) ? plain : badge('No answer yet', 'warn', false);
  return badge(deposit ? 'Being credited' : 'On its way', 'warn', false);
}

/** A move that has not arrived yet, in the words of where it is. */
function awaited(o: AgentOperationView, venue: MoneyVenue, amount: string): string {
  const deposit = o.kind === 'venue-deposit';
  const what = deposit ? `${amount} to ${venue.name}` : `${amount} from ${venue.name}`;
  if (o.status === 'sent') return `${what}: being confirmed on ${venue.chainName}`;
  const usual = deposit ? venue.depositTime : venue.withdrawalTime;
  const time = usual === null ? '' : `, usually ${usual}`;
  return `${what}: ${deposit ? 'being credited' : 'on its way'}${time}`;
}

function lineOf(o: AgentOperationView, venue: MoneyVenue, now: number): Omit<StatusLine, 'id'> {
  const deposit = o.kind === 'venue-deposit';
  const amount = `${formatAmount(fromBaseUnits(o.amount ?? '0', USDC_DECIMALS))} USDC`;
  if (o.status === 'failed' || o.status === 'dropped') {
    const what = deposit ? `Deposit of ${amount} to ${venue.name}` : `Withdrawal of ${amount} from ${venue.name}`;
    return { state: 'failed', text: `${what} failed: ${o.error ?? 'it did not go through'}` };
  }
  if (o.arrivedAt !== null) {
    if (deposit) return { state: 'done', text: `${amount} credited on ${venue.name}` };
    const kept = venue.withdrawalFee === '0' ? '' : `, less its fee of ${venue.withdrawalFee} USDC`;
    return { state: 'done', text: `${amount} from ${venue.name} arrived${kept}` };
  }
  if (o.status === 'sent' && !byWallet(o)) {
    return {
      state: 'warn',
      text: `${venue.name} did not answer about the ${amount} to withdraw: look at the account before you ask again`,
    };
  }
  if (elapsed(o.sentAt ?? o.createdAt, now) >= (venue.lateMs ?? LATE_MS)) {
    const what = deposit ? `${amount} to ${venue.name}` : `${amount} from ${venue.name}`;
    return { state: 'warn', text: `${what}: taking longer than usual, the app keeps looking for it` };
  }
  return { state: 'busy', text: awaited(o, venue, amount) };
}

/** Whether a move is worth a line on the page: under way, or over a moment ago. */
function shown(o: AgentOperationView, now: number): boolean {
  // One refused before it left already said so where it was asked.
  if (o.kind === 'transfer' || o.sentAt === null) return false;
  if (onItsWay(o, now)) return true;
  if (o.arrivedAt !== null) return elapsed(o.arrivedAt, now) < SHOWN_AFTER_MS;
  const failed = o.status === 'failed' || o.status === 'dropped';
  return failed && o.finishedAt !== null && elapsed(o.finishedAt, now) < FAILURE_SHOWN_MS;
}

/** The moves of a wallet to tell on its page, newest first. */
export function venueMoves(
  operations: readonly AgentOperationView[],
  walletId: string,
  now: number = Date.now(),
): VenueMoveLine[] {
  return operations.flatMap((o) => {
    const venue = venueOfOperation(o);
    if (o.walletId !== walletId || !venue || !shown(o, now)) return [];
    return [{ id: o.id, ...lineOf(o, venue, now), brings: o.kind === 'venue-withdraw' ? o.asset : null }];
  });
}
