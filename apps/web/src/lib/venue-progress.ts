import type { AgentOperationView } from '@defigents/api-contract';
import { fromBaseUnits, operationStatus, type OperationStatusView } from './agents-send.ts';
import { formatAmount } from './format.ts';
import { venueOfOperation, type PerpVenue } from './venues.ts';

/**
 * USDC between a managed wallet and a venue, step by step (ADR 0052): the chain or the venue takes it
 * at once, and it shows on the other side some time later. Pure: the components draw what this says.
 */

const USDC_DECIMALS = 6;
const MINUTE_MS = 60_000;
/** The worker follows an operation this long; past it, only what is known is said. */
const FOLLOWED_MS = 4 * 60 * MINUTE_MS;
/** Past this a move takes longer than usual: nine in ten from Hyperliquid take under seven minutes. */
const LATE_MS = 10 * MINUTE_MS;
/** How long a finished move stays on the page. */
const SHOWN_AFTER_MS = 5 * MINUTE_MS;

export type StepState = 'done' | 'now' | 'next' | 'failed';

export interface MoveStep {
  readonly label: string;
  readonly state: StepState;
  /** The transaction that made it, when there is one. */
  readonly txHash: string | null;
}

export interface VenueMoveProgress {
  readonly id: string;
  readonly title: string;
  /** `25 USDC`. */
  readonly amount: string;
  readonly chain: string;
  readonly sentAt: string;
  readonly badge: OperationStatusView;
  readonly steps: readonly MoveStep[];
  /** What to expect, or what happened. */
  readonly note: string;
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

/** `45 s`, `4 min 21 s`. */
export function spent(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = `${String(Math.floor(seconds / 60))} min`;
  const rest = seconds % 60;
  return rest === 0 ? minutes : `${minutes} ${String(rest)} s`;
}

function step(label: string, state: StepState, txHash: string | null = null): MoveStep {
  return { label, state, txHash };
}

/** The chain's answer about our own transaction. */
const ON_CHAIN: Readonly<Record<AgentOperationView['status'], StepState>> = {
  preparing: 'next',
  sent: 'now',
  confirmed: 'done',
  failed: 'failed',
  dropped: 'failed',
};

// What is under way never reads as done already.
const CHAIN_LABEL: Readonly<Record<StepState, string>> = {
  done: 'Confirmed',
  now: 'Being confirmed',
  next: 'Confirmation',
  failed: 'Failed',
};
const CREDIT_LABEL = { done: 'Credited', now: 'Being credited', next: 'Credit' } as const;
const ARRIVAL_LABEL = { done: 'Arrived in', now: 'On its way to', next: 'Arrival in' } as const;

function depositSteps(o: AgentOperationView, venue: PerpVenue, walletName: string): MoveStep[] {
  const chain = o.arrivedAt === null ? ON_CHAIN[o.status] : 'done';
  const awaited = chain === 'done' ? 'now' : 'next';
  const credit = o.arrivedAt === null ? awaited : 'done';
  return [
    step(`Sent from ${walletName}`, 'done'),
    step(`${CHAIN_LABEL[chain]} on ${venue.chainName}`, chain, o.txHash),
    step(`${CREDIT_LABEL[credit]} on ${venue.name}`, credit),
  ];
}

function withdrawalSteps(o: AgentOperationView, venue: PerpVenue, walletName: string): MoveStep[] {
  if (byWallet(o)) {
    const chain = o.arrivedAt === null ? ON_CHAIN[o.status] : 'done';
    const landing = chain === 'done' ? 'now' : 'next';
    const landed = o.arrivedAt === null ? landing : 'done';
    return [
      step(`${CHAIN_LABEL[chain]} on ${venue.chainName}`, chain, o.txHash),
      step(`${ARRIVAL_LABEL[landed]} ${walletName}`, landed),
    ];
  }
  const answered = o.status === 'confirmed' || o.arrivedAt !== null;
  const awaited = answered ? 'now' : 'next';
  const arrival = o.arrivedAt === null ? awaited : 'done';
  return [
    answered ? step(`Accepted by ${venue.name}`, 'done') : step(`Waiting for ${venue.name} to accept it`, 'now'),
    step(`${ARRIVAL_LABEL[arrival]} ${walletName} on ${venue.chainName}`, arrival, o.txHash),
  ];
}

function noteOf(o: AgentOperationView, venue: PerpVenue, now: number): string {
  const deposit = o.kind === 'venue-deposit';
  if (o.status === 'failed' || o.status === 'dropped') return o.error ?? 'It did not go through.';
  if (o.arrivedAt !== null) {
    const took = spent(Date.parse(o.arrivedAt) - Date.parse(o.sentAt ?? o.createdAt));
    if (deposit) return `Credited after ${took}.`;
    const kept = venue.withdrawalFee === '0' ? '' : ` ${venue.name} kept ${venue.withdrawalFee} USDC.`;
    return `Arrived after ${took}.${kept}`;
  }
  if (o.status === 'sent' && !byWallet(o)) {
    return `${venue.name} did not answer in time, so it may or may not have taken the request. Look at the account before you ask again: if it was taken, the money arrives by itself.`;
  }
  if (elapsed(o.sentAt ?? o.createdAt, now) >= LATE_MS) {
    return 'It is taking longer than usual. The app keeps looking for it: there is nothing to do here.';
  }
  if (o.status === 'sent') return `${venue.chainName} takes a few seconds.`;
  return deposit ? venue.depositTime : venue.withdrawalTime;
}

/** Whether a move is worth a place on the page: under way, or finished a moment ago. */
function shown(o: AgentOperationView, now: number): boolean {
  // One refused before it left already said so where it was asked.
  if (o.kind === 'transfer' || o.sentAt === null) return false;
  if (onItsWay(o, now)) return true;
  const end = o.arrivedAt ?? (o.status === 'failed' || o.status === 'dropped' ? o.finishedAt : null);
  return end !== null && elapsed(end, now) < SHOWN_AFTER_MS;
}

function badgeOf(o: AgentOperationView, now: number): OperationStatusView {
  const status = moveStatus(o, now);
  const late = !status.done && elapsed(o.sentAt ?? o.createdAt, now) >= LATE_MS;
  return late ? { ...status, label: 'Taking longer' } : status;
}

/** The moves of a wallet to show on its page, newest first. */
export function venueMoves(
  operations: readonly AgentOperationView[],
  wallet: { readonly id: string; readonly name: string },
  now: number = Date.now(),
): VenueMoveProgress[] {
  return operations.flatMap((o) => {
    const venue = venueOfOperation(o);
    if (o.walletId !== wallet.id || !venue || o.sentAt === null || !shown(o, now)) return [];
    const deposit = o.kind === 'venue-deposit';
    return [
      {
        id: o.id,
        title: deposit ? `Deposit to ${venue.name}` : `Withdrawal from ${venue.name}`,
        amount: `${formatAmount(fromBaseUnits(o.amount ?? '0', USDC_DECIMALS))} USDC`,
        chain: o.chain,
        sentAt: o.sentAt,
        badge: badgeOf(o, now),
        steps: (deposit ? depositSteps : withdrawalSteps)(o, venue, wallet.name),
        note: noteOf(o, venue, now),
      },
    ];
  });
}
