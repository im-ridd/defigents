import type { DepositSwapCoinView, DepositSwapStageName, DepositSwapView } from '@defigents/api-contract';
import { amountOf, contractOf, needsReference, shortTime, swapStatusText } from './deposit-swap.ts';
import { explorerArrivalsUrl, explorerTxUrl } from './explorers.ts';

/** A swap as a walk of a few steps, always the same ones: what is done, where it is now and what is left. */

export type StepState = 'done' | 'now' | 'wrong' | 'next';

export interface SwapStep {
  readonly id: 'deposit' | 'confirm' | 'swap' | 'deliver' | 'refund';
  readonly state: StepState;
  readonly title: string;
  /** Why it stopped, how long it takes, what to do. */
  readonly notes: readonly string[];
  /** Where the network shows it. */
  readonly link: { readonly label: string; readonly url: string } | null;
}

/** How far each stage went: the step it stands on. */
const STANDS_ON: Readonly<Record<DepositSwapStageName, SwapStep['id'] | 'end'>> = {
  waiting: 'deposit',
  incomplete: 'deposit',
  expired: 'deposit',
  received: 'confirm',
  swapping: 'swap',
  failed: 'swap',
  refunding: 'refund',
  refunded: 'end',
  delivered: 'end',
};
/** It stands there because something went wrong. */
const STUCK: ReadonlySet<DepositSwapStageName> = new Set(['incomplete', 'expired', 'failed']);
const REFUND: ReadonlySet<DepositSwapStageName> = new Set(['refunding', 'refunded']);

/** The coins return to the refund address, or already did. */
export const comesBack = ({ status }: DepositSwapView): boolean => REFUND.has(status.stage);

/** Less than agreed arrived at an address of ours: the rest can still follow, to the same address. */
export const takesTheRest = ({ signed, status }: DepositSwapView): boolean => signed && status.stage === 'incomplete';

/** What is still to be sent, in base units; null when it is not known how much arrived. */
export function restOf({ sellAmount, status: { received } }: DepositSwapView): string | null {
  if (received === null) return null;
  const rest = BigInt(sellAmount) - BigInt(received);
  return rest > 0n ? rest.toString() : null;
}

const FORWARD = ['deposit', 'confirm', 'swap', 'deliver'] as const;
const BACK = ['deposit', 'swap', 'refund'] as const;

type Titles = Readonly<Record<StepState, string>>;

/** What each step is called before, while and after. `line` says the same of the whole swap, and why it stopped. */
function titlesOf(
  id: SwapStep['id'],
  { swap, sell, buy, line }: Readonly<{ swap: DepositSwapView; line: string } & Coins>,
): Titles {
  const { received, delivered } = swap.status;
  const sent = amountOf(received ?? swap.sellAmount, sell);
  switch (id) {
    case 'deposit':
      return { next: '', now: line, wrong: line, done: `${sent} arrived` };
    case 'confirm':
      return {
        next: 'The network confirms it',
        now: 'The network is confirming it',
        wrong: line,
        done: 'Confirmed by the network',
      };
    case 'swap':
      return {
        next: `${sell.symbol} becomes ${buy.symbol}`,
        now: `Swapping ${sell.symbol} for ${buy.symbol}`,
        wrong: swap.status.stage === 'failed' ? line : 'Not swapped',
        done: `Swapped for ${buy.symbol}`,
      };
    case 'deliver':
      return {
        next: `${buy.symbol} at your address`,
        now: `Sending your ${buy.symbol}`,
        wrong: line,
        done: delivered === null ? 'Delivered to your address' : `${amountOf(delivered, buy)} at your address`,
      };
    case 'refund':
      return { next: '', now: `Your ${sell.symbol} is on its way back`, wrong: line, done: line };
  }
}

type Coins = Readonly<{ sell: DepositSwapCoinView; buy: DepositSwapCoinView }>;

/** Off Solana the swap pays the recipient itself: one transaction swaps and delivers, and there is no other to show. */
const paidBySwap = ({ signed }: DepositSwapView, buy: DepositSwapCoinView): boolean =>
  signed && buy.chain.startsWith('eip155:');

const txLink = (chain: string, hash: string | null): SwapStep['link'] => {
  const url = hash === null ? undefined : explorerTxUrl(chain, hash, '');
  return url === undefined ? null : { label: 'Transaction', url };
};

function linkOf(
  id: SwapStep['id'],
  { status, recipient, ...swap }: DepositSwapView,
  { sell, buy }: Coins,
): SwapStep['link'] {
  const { depositTx, payoutTx, refundTx } = status;
  const together = paidBySwap({ status, recipient, ...swap }, buy);
  switch (id) {
    case 'deposit':
      return txLink(sell.chain, depositTx);
    case 'confirm':
      return null;
    case 'swap':
      return together ? txLink(buy.chain, payoutTx) : null;
    case 'deliver': {
      if (!together) return txLink(buy.chain, payoutTx);
      const url = explorerArrivalsUrl(buy.chain, recipient, contractOf(buy.asset) === null);
      return payoutTx === null || url === undefined ? null : { label: 'Your address', url };
    }
    case 'refund':
      return txLink(sell.chain, refundTx);
  }
}

function stateOf(index: number, at: number, stuck: boolean): StepState {
  if (index < at) return 'done';
  if (index > at) return 'next';
  return stuck ? 'wrong' : 'now';
}

/** "Usually about 40 s from the deposit", while the swap is on its way and in time. */
function paceNote({ seconds, status: { stage, late } }: DepositSwapView): string[] {
  const moving = stage === 'received' || stage === 'swapping';
  return moving && !late && seconds !== null ? [`Usually about ${shortTime(seconds)} from the deposit`] : [];
}

/** The steps worth showing: after the one where a swap ended there is nothing to wait for. */
function pathOf({ signed, status: { stage } }: DepositSwapView): readonly SwapStep['id'][] {
  if (REFUND.has(stage)) return BACK;
  // Less than agreed, at a service: it only comes back. At an address of ours the rest can still be sent.
  if (stage === 'expired' || (stage === 'incomplete' && !signed)) return FORWARD.slice(0, 1);
  return stage === 'failed' ? FORWARD.slice(0, 3) : FORWARD;
}

/**
 * The steps of a swap: deposit, confirmation, swap, delivery; one that comes back ends with its refund instead.
 * What there is to know now stands under the step it is on, why it was not swapped under the swap.
 */
export function swapSteps(swap: DepositSwapView, sell: DepositSwapCoinView, buy: DepositSwapCoinView): SwapStep[] {
  const { stage } = swap.status;
  const { line, notes } = swapStatusText(swap, sell, buy);
  const back = comesBack(swap);
  const path = pathOf(swap);
  const on = STANDS_ON[stage];
  const at = on === 'end' ? path.length : path.findIndex((id) => id === on);
  const explained = Math.min(at, path.length - 1);
  return path.map((id, index) => {
    const state = back && id === 'swap' ? 'wrong' : stateOf(index, at, STUCK.has(stage));
    const told = back ? id === 'swap' : index === explained;
    return {
      id,
      state,
      title: titlesOf(id, { swap, sell, buy, line })[state],
      notes: told ? [...notes, ...paceNote(swap)] : [],
      link: linkOf(id, swap, { sell, buy }),
    };
  });
}

export interface SwapReach {
  /** From 0, nothing sent, to 100, delivered. */
  readonly percent: number;
  readonly tone: 'moving' | 'good' | 'warning';
}

const PERCENT: Readonly<Record<DepositSwapStageName, number>> = {
  waiting: 0,
  expired: 0,
  incomplete: 15,
  received: 35,
  swapping: 70,
  failed: 70,
  refunding: 70,
  refunded: 0,
  delivered: 100,
};

/** How far the coins are on the line between the two. */
export function swapReach(swap: DepositSwapView): SwapReach {
  const { stage } = swap.status;
  const percent = PERCENT[stage];
  if (stage === 'delivered') return { percent, tone: 'good' };
  const wrong = STUCK.has(stage) || comesBack(swap) || needsReference(swap);
  return { percent, tone: wrong ? 'warning' : 'moving' };
}
