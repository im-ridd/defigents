import type { AssetId, ChainId } from '../ids/caip.ts';
import { chainId, nativeAssetId, parseAssetId, parseChainId } from '../ids/caip.ts';
import type { DepositSwapStage, DepositSwapTrouble } from './progress.ts';

/**
 * A swap through a deposit address of ours (ADR 0063), as a decision: what was agreed, what was sent so far and what
 * the address holds now give the next step. Nothing is remembered but what is written down, so whoever takes over
 * after a restart decides the same.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const OWN_SWAP_SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

/**
 * How long a deposit must have been there before it is swapped, and a balance settled after a transaction of ours. A
 * swap spends the very coins of its deposit: if the network took them back, the swap would fall with them, so nobody
 * waits for the last word of the network (a quarter of an hour on Ethereum and Arbitrum).
 */
const SETTLE_MS: Readonly<Record<string, number>> = {
  'eip155:1': 30 * SECOND,
  'eip155:42161': 8 * SECOND,
  [OWN_SWAP_SOLANA]: 8 * SECOND,
};
/** From the deposit to the delivery, in seconds: told to the user, and nothing hangs on it. */
const USUAL_SECONDS: Readonly<Record<string, number>> = {
  'eip155:1': 120,
  'eip155:42161': 60,
  [OWN_SWAP_SOLANA]: 60,
};

/** The networks where an address of ours can take a deposit: the signer has the same list. */
export const OWN_SWAP_CHAINS: readonly ChainId[] = Object.keys(SETTLE_MS).map((chain) => {
  const { namespace, reference } = parseChainId(chain);
  return chainId(namespace, reference);
});
export const isOwnSwapChain = (chain: string): boolean => Object.hasOwn(SETTLE_MS, chain);
/** The coin those networks are paid with. */
export function ownSwapCoin(chain: ChainId): AssetId | undefined {
  if (!isOwnSwapChain(chain)) return undefined;
  return nativeAssetId(chain, chain === OWN_SWAP_SOLANA ? 501 : 60);
}
export const ownSwapSeconds = (chain: string): number | null => USUAL_SECONDS[chain] ?? null;

/** How long the address is shown, and how long after that a deposit may still be swapped. */
export const OWN_SWAP_SHOWN_MS = 30 * MINUTE;
export const OWN_SWAP_LIFE_MS = HOUR;
/** A deposit that comes later still goes back by itself. */
export const OWN_SWAP_WATCHED_MS = 30 * DAY;
/** Confirmed with the user on 2026-12-29: this long we look for a price, or for the rest of a deposit. */
export const OWN_SWAP_PATIENCE_MS = 10 * MINUTE;

/**
 * `sweep`: what is ours and nobody used, back to the wallet it came from. `repay`: the gas we put forward, which the
 * deposit gives back to that wallet in the coin sent. `account`: that wallet opens the token account
 * of the deposit, where tokens need one.
 */
export type OwnSwapPurpose =
  'fund' | 'account' | 'gas' | 'approve' | 'swap' | 'deliver' | 'fee' | 'repay' | 'refund' | 'sweep';
/** `dropped`: the network never took it, or refused it when it was sent. */
export type OwnTransactionStatus = 'pending' | 'confirmed' | 'failed' | 'dropped';

/** A transaction signed for a swap, written down before it was sent. */
export interface OwnTransaction {
  readonly purpose: OwnSwapPurpose;
  readonly status: OwnTransactionStatus;
  /** Base units of what it moves. */
  readonly amount: bigint;
  /** What it costs in the network's coin, as estimated. */
  readonly fee: bigint;
  /** What whoever is paid held just before, in base units of what they are paid; null when it was not read. */
  readonly before: bigint | null;
  readonly hash: string;
  readonly sentAt: Date;
  /** When its end was seen; null while pending. */
  readonly endedAt: Date | null;
}

export interface OwnSwap {
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  readonly sellAmount: bigint;
  /** What stays out of the swap and comes to us once it went through, in base units of `sell`; null for nothing. */
  readonly keeps: { readonly amount: bigint; readonly to: string } | null;
  /** The same for the gas we put forward, when it does not leave with `keeps`: it goes to the gas wallet. */
  readonly repays: bigint;
  /** The deposit is ours to send, from the wallet that pays the gas: what came back to it is turned into gas. */
  readonly fromGasWallet: boolean;
  /** After this it is no longer swapped: what is there goes back. */
  readonly expiresAt: Date;
  /** After this nobody looks at the address any more. */
  readonly watchUntil: Date;
  /** When something was first seen on the address. */
  readonly seenAt: Date | null;
  /** Since when no route gives the minimum; null while one does. */
  readonly missedAt: Date | null;
  /** What is left there because sending it costs more than it is worth. */
  readonly ignored: bigint;
  /** Oldest first. */
  readonly transactions: readonly OwnTransaction[];
}

/** What the address holds now, in base units. */
export interface OwnHoldings {
  readonly sell: bigint;
  readonly buy: bigint;
  /** The network's own coin; the same as `sell` or `buy` when that is the one. */
  readonly native: bigint;
  /** Token accounts that are open and empty, each with a rent in it (Solana). */
  readonly accounts: number;
}

export type OwnSwapStep =
  /** A transaction is on its way: ask the network where it stands. */
  | { readonly do: 'follow'; readonly transaction: OwnTransaction }
  | { readonly do: 'wait'; readonly stage: DepositSwapStage }
  /** The deposit itself, from the gas wallet. */
  | { readonly do: 'fund' }
  /** The token account of the deposit, from the gas wallet: whoever sends would pay for it, and it stays ours. */
  | { readonly do: 'account' }
  | { readonly do: 'swap' }
  /** Undefined: everything it holds of the coin bought. */
  | { readonly do: 'deliver'; readonly amount: bigint | undefined }
  /** Our part, once whoever receives was paid. */
  | { readonly do: 'fee'; readonly amount: bigint; readonly to: string }
  | { readonly do: 'repay'; readonly amount: bigint }
  | { readonly do: 'refund'; readonly trouble: DepositSwapTrouble | null }
  /** Undefined: all the gas that is left, when none of it can be anybody else's. Empty accounts are closed with it. */
  | { readonly do: 'sweep'; readonly amount: bigint | undefined }
  /** The deposit is gone and nothing of ours explains it: something the network seemed to refuse may have gone through. */
  | { readonly do: 'recheck' }
  /** It came to its end: only what arrives later is looked for. */
  | { readonly do: 'rest'; readonly stage: DepositSwapStage; readonly trouble?: DepositSwapTrouble };

/** Times a swap may fail on the network before the deposit goes back: each one costs gas. */
export const OWN_SWAP_ATTEMPTS = 3;
/** The gas left on an address is looked after this long from its end: it is worth cents. On Solana, as it is watched. */
export const OWN_SWAP_SWEEP_MS = 3 * DAY;
/** The account of the deposit is opened within this long, or whoever sends does it: then it changes nothing. */
const ACCOUNT_OPENED_WITHIN_MS = 5 * MINUTE;
/** How many times gas is sent to one address: more would mean that something else is wrong. */
export const OWN_SWAP_GAS_TOP_UPS = 4;

const failuresOf = (swap: OwnSwap, purpose: OwnSwapPurpose): number =>
  swap.transactions.filter((t) => t.purpose === purpose && t.status === 'failed').length;
/** Whether the address may still be sent gas. */
export const canSendGas = (swap: OwnSwap): boolean =>
  swap.transactions.filter((t) => t.purpose === 'gas' && t.status !== 'dropped').length < OWN_SWAP_GAS_TOP_UPS;

const isNative = (asset: AssetId): boolean => parseAssetId(asset).assetNamespace === 'slip44';
const isSolana = (chain: ChainId): boolean => chain === OWN_SWAP_SOLANA;

const confirmed = (swap: OwnSwap, purpose: OwnSwapPurpose): OwnTransaction | undefined =>
  swap.transactions.findLast((t) => t.purpose === purpose && t.status === 'confirmed');

const sumOf = (amounts: readonly bigint[]): bigint => amounts.reduce((sum, amount) => sum + amount, 0n);

const since = (at: Date | null, now: Date): number => (at === null ? 0 : now.getTime() - at.getTime());

/** Balances may lag behind a transaction that has just gone through. */
function isSettling(swap: OwnSwap, now: Date): boolean {
  const ended = Math.max(0, ...swap.transactions.map((t) => t.endedAt?.getTime() ?? 0));
  return now.getTime() - ended < (SETTLE_MS[swap.chain] ?? MINUTE);
}

/** SOL bought lands among the SOL that pays the network: what came with the swap, and nothing of ours. */
function boughtSol(swapped: OwnTransaction, held: OwnHoldings): bigint | undefined {
  if (swapped.before === null) return undefined;
  const bought = held.native - swapped.before + swapped.fee;
  return bought > 0n ? bought : undefined;
}

/** On Solana what is bought stays on the address, and is delivered in a second step. */
function deliveryOf(swap: OwnSwap, swapped: OwnTransaction, held: OwnHoldings): OwnSwapStep | undefined {
  if (!isSolana(swap.chain) || confirmed(swap, 'deliver') !== undefined) return undefined;
  const waiting: OwnSwapStep = { do: 'wait', stage: 'swapping' };
  if (isNative(swap.buy)) {
    const amount = boughtSol(swapped, held);
    return amount === undefined ? waiting : { do: 'deliver', amount };
  }
  return held.buy > 0n ? { do: 'deliver', amount: undefined } : waiting;
}

/** What to do with a deposit that is there, and was not swapped yet. */
function depositStep(swap: OwnSwap, left: bigint, now: Date): OwnSwapStep {
  if (now.getTime() >= swap.expiresAt.getTime()) return { do: 'refund', trouble: 'too-late' };
  const age = since(swap.seenAt, now);
  if (age < (SETTLE_MS[swap.chain] ?? MINUTE)) return { do: 'wait', stage: 'received' };
  if (left < swap.sellAmount) {
    // The rest may be on its way.
    if (age < OWN_SWAP_PATIENCE_MS) return { do: 'wait', stage: 'incomplete' };
    return { do: 'refund', trouble: 'wrong-amount' };
  }
  if (since(swap.missedAt, now) >= OWN_SWAP_PATIENCE_MS) return { do: 'refund', trouble: 'price-moved' };
  if (failuresOf(swap, 'swap') >= OWN_SWAP_ATTEMPTS) return { do: 'refund', trouble: 'other' };
  return { do: 'swap' };
}

/** Only what the network never took is sent again: on Solana the signer would not sign it twice. */
function canTryAgain(swap: OwnSwap, purpose: OwnSwapPurpose): boolean {
  const tries = swap.transactions.filter((t) => t.purpose === purpose);
  const isOver = tries.some((t) => t.status !== 'dropped') || (tries.length > 0 && isSolana(swap.chain));
  return !isOver && tries.length < OWN_SWAP_ATTEMPTS;
}

/** What comes to us out of a deposit: given up, it goes back to who sent it. */
export type OwnSwapShare = 'fee' | 'repay';
export const isOwnSwapShare = (purpose: string): purpose is OwnSwapShare => purpose === 'fee' || purpose === 'repay';

const smaller = (one: bigint, other: bigint): bigint => (one < other ? one : other);

/**
 * Our part, while it can still be sent. The signer signs each once: another try is only the same transaction again, which
 * Solana does not allow. What we cannot have goes back with the rest. The gas comes first: it was really spent.
 */
function shareOf(swap: OwnSwap, left: bigint, givenUp: readonly OwnSwapShare[]): OwnSwapStep | undefined {
  const canHave = (share: OwnSwapShare): boolean => !givenUp.includes(share) && canTryAgain(swap, share);
  if (swap.repays > 0n && canHave('repay')) return { do: 'repay', amount: smaller(left, swap.repays) };
  if (swap.keeps === null || !canHave('fee')) return undefined;
  const { amount, to } = swap.keeps;
  return { do: 'fee', amount: smaller(left, amount), to };
}

/** Paid by the gas wallet, and not out of what the address holds. */
const LEAVES_GAS_WALLET: ReadonlySet<OwnSwapPurpose> = new Set(['gas', 'fund', 'account']);

/** The gas that is still there, by our own count: what was sent since the last time it was taken back, less the fees. */
function gasLeft({ transactions }: OwnSwap): bigint {
  const swept = transactions.findLastIndex((t) => t.purpose === 'sweep' && t.status === 'confirmed');
  const reached = transactions.slice(swept + 1).filter((t) => t.status === 'confirmed' || t.status === 'failed');
  const sent = sumOf(reached.filter((t) => t.purpose === 'gas' && t.status === 'confirmed').map((t) => t.amount));
  return sent - sumOf(reached.filter((t) => !LEAVES_GAS_WALLET.has(t.purpose)).map((t) => t.fee));
}

/**
 * Whether what is left may be taken back (again). On Solana each time is another transaction: what comes late leaves
 * something behind too, and an account that is empty is still worth its rent.
 */
function canSweep(swap: OwnSwap, now: Date): boolean {
  if (isNative(swap.sell)) return false;
  if (!isSolana(swap.chain)) return since(swap.expiresAt, now) < OWN_SWAP_SWEEP_MS && canTryAgain(swap, 'sweep');
  return (
    now.getTime() < swap.watchUntil.getTime() &&
    swap.transactions.filter((t) => t.purpose === 'sweep').length < OWN_SWAP_ATTEMPTS
  );
}

/**
 * The gas we sent and its transactions did not use, once nothing else is left to do there, and the rent of the accounts
 * that are empty. Never more than that: what somebody sent there by mistake is not ours.
 */
function sweepOf(swap: OwnSwap, held: OwnHoldings, now: Date): OwnSwapStep | undefined {
  const ours = gasLeft(swap);
  const isThere = held.accounts > 0 ? held.native === 0n || ours > 0n : held.native > 0n && ours > 0n;
  if (!isThere || !canSweep(swap, now)) return undefined;
  // The fees are those estimated: a tenth more than expected is still ours.
  const isAllOurs = held.native === 0n || held.native * 10n <= ours * 11n;
  return { do: 'sweep', amount: isAllOurs ? undefined : ours };
}

/** What a step is decided on, besides the swap. */
interface Look {
  readonly held: OwnHoldings;
  /** Of the coin sent, without what was left as not worth sending. */
  readonly left: bigint;
  readonly now: Date;
  readonly givenUp: readonly OwnSwapShare[];
}

/** What is bought goes to who receives it, then our part comes to us, and what is left goes back. */
function afterSwap(swap: OwnSwap, swapped: OwnTransaction, { held, left, now, givenUp }: Look): OwnSwapStep {
  // On Solana the delivery is a transaction of its own: once it went through, whoever receives has it.
  if (isSettling(swap, now)) return { do: 'wait', stage: confirmed(swap, 'deliver') ? 'delivered' : 'swapping' };
  const delivery = deliveryOf(swap, swapped, held);
  if (delivery !== undefined) return delivery;
  if (left === 0n) return sweepOf(swap, held, now) ?? { do: 'rest', stage: 'delivered' };
  return shareOf(swap, left, givenUp) ?? { do: 'refund', trouble: null };
}

/** What arrives after a refund goes back as well. */
function afterRefund(swap: OwnSwap, held: OwnHoldings, left: bigint, now: Date): OwnSwapStep {
  if (isSettling(swap, now)) return { do: 'rest', stage: 'refunded' };
  if (left === 0n) return sweepOf(swap, held, now) ?? { do: 'rest', stage: 'refunded' };
  return { do: 'refund', trouble: null };
}

/**
 * The next step of a swap. One transaction at a time: while one is on its way, nothing else is decided. `givenUp` are
 * the parts of ours that could not be built or signed just now.
 */
export function nextOwnSwapStep(
  swap: OwnSwap,
  held: OwnHoldings,
  now: Date,
  givenUp: readonly OwnSwapShare[] = [],
): OwnSwapStep {
  const pending = swap.transactions.find((t) => t.status === 'pending');
  if (pending !== undefined) return { do: 'follow', transaction: pending };
  const swapped = confirmed(swap, 'swap');
  // What was left as not worth sending counts as nothing until something is added to it.
  const left = held.sell > swap.ignored ? held.sell : 0n;
  if (swapped !== undefined) return afterSwap(swap, swapped, { held, left, now, givenUp });
  if (confirmed(swap, 'refund') !== undefined) return afterRefund(swap, held, left, now);
  if (left > 0n) return depositStep(swap, left, now);
  if (swap.seenAt !== null && swap.ignored === 0n) return { do: 'recheck' };
  if (now.getTime() < swap.expiresAt.getTime()) return beforeDeposit(swap, held, now);
  if (tookAnother(swap, held)) return { do: 'rest', stage: 'failed', trouble: 'wrong-coin' };
  // Nobody sent anything: the account we opened goes home.
  const sweep = isSettling(swap, now) ? undefined : sweepOf(swap, held, now);
  return sweep ?? { do: 'rest', stage: 'expired' };
}

/** Once, and only where the deposit needs it: whoever was faster has opened it, and then there is nothing to do. */
function wantsAccount(swap: OwnSwap, held: OwnHoldings, now: Date): boolean {
  if (!isSolana(swap.chain) || isNative(swap.sell) || held.accounts > 0 || swap.seenAt !== null) return false;
  const openedAt = swap.expiresAt.getTime() - OWN_SWAP_LIFE_MS;
  return now.getTime() - openedAt < ACCOUNT_OPENED_WITHIN_MS && !swap.transactions.some((t) => t.purpose === 'account');
}

/** Our own deposit is sent once, as the signer signs it once: when it is lost, the operator asks for another swap. */
function beforeDeposit(swap: OwnSwap, held: OwnHoldings, now: Date): OwnSwapStep {
  if (!swap.fromGasWallet) {
    return wantsAccount(swap, held, now) ? { do: 'account' } : { do: 'wait', stage: 'waiting' };
  }
  const sent = swap.transactions.findLast((t) => t.purpose === 'fund');
  if (sent === undefined) return { do: 'fund' };
  return sent.status === 'confirmed' ? { do: 'wait', stage: 'waiting' } : { do: 'rest', stage: 'expired' };
}

/** Something was sent there, and not the coin agreed. Only the other coins we read are noticed. */
function tookAnother(swap: OwnSwap, held: OwnHoldings): boolean {
  if (swap.transactions.some((t) => t.purpose !== 'account') || swap.ignored > 0n) return false;
  return held.buy > 0n || (held.native > 0n && !isNative(swap.sell));
}

/** When to look at a swap again, in milliseconds; null when nobody has to. */
export function lookAtOwnSwapIn(swap: OwnSwap, step: OwnSwapStep, now: Date): number | null {
  const idle = step.do === 'rest' || step.do === 'wait' || step.do === 'recheck';
  if (idle && now.getTime() >= swap.watchUntil.getTime()) return null;
  if (step.do === 'rest') return since(swap.expiresAt, now) < DAY ? 10 * MINUTE : HOUR;
  if (step.do === 'recheck') return MINUTE;
  if (step.do === 'wait' && (step.stage === 'waiting' || step.stage === 'incomplete')) return 15 * SECOND;
  return 5 * SECOND;
}
