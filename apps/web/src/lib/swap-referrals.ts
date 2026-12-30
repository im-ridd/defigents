import type { AcceptSwapReferralResponse } from '@defigents/api-contract';
import { scaled } from './decimal-text.ts';
import { formatPercent } from './format.ts';

/** Who brings people to Swap gets a part of our fee: how their link and the book read. */

const CODE = /^[a-z2-9]{8}$/u;
/** Of the book: the API takes no finer amount. */
const USD_DECIMALS = 6;
const STORED = 'defigents:swap-referral';

export const referralLink = (origin: string, code: string): string => `${origin}/r/${code}`;

/** The code of the link somebody came through, kept in this browser until they are signed in and open Swap. */
export function keepReferralCode(code: string): void {
  if (!CODE.test(code)) return;
  try {
    // The first link counts.
    if (window.localStorage.getItem(STORED) === null) window.localStorage.setItem(STORED, code);
  } catch {
    // Storage unavailable: the link is lost, and Swap works all the same.
  }
}

export function keptReferralCode(): string | null {
  try {
    const code = window.localStorage.getItem(STORED);
    return code !== null && CODE.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function forgetReferralCode(): void {
  try {
    window.localStorage.removeItem(STORED);
  } catch {
    // Storage unavailable: there is nothing to forget.
  }
}

/** "25%" */
export const sharePercent = (shareBps: number): string => formatPercent(String(shareBps / 100));

/** What somebody who just came through a link is told; nothing when the link does not count for them. */
export function arrivalText(outcome: AcceptSwapReferralResponse['outcome']): string | null {
  if (outcome === 'accepted') {
    return 'You came through an invitation: who invited you gets a part of our fee. Your price does not change.';
  }
  return outcome === 'own' ? 'This is your own link: share it with somebody else.' : null;
}

/** "3 swaps by 2 people" */
export function activityText(swaps: number, people: number): string {
  const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
  return `${count(swaps, 'swap', 'swaps')} by ${count(people, 'person', 'people')}`;
}

/** What is wrong with a payment as typed; null when it can be written in the book. */
export function paymentProblem(typed: string, transaction: string, dueUsd: string): string | null {
  const usd = dollarsTyped(typed);
  if (usd === null) return 'Write the dollars paid, for example 12.50';
  if ((scaled(usd, USD_DECIMALS) ?? 0n) > (scaled(dueUsd, USD_DECIMALS) ?? 0n))
    return 'This is more than what they are still owed';
  if (!/^[0-9A-Za-z]{32,100}$/u.test(transaction.trim())) return 'Paste the transaction, without its link';
  return null;
}

/** "12,50" as "12.50"; null when it is not an amount of dollars above zero. */
export function dollarsTyped(typed: string): string | null {
  const text = typed.trim().replace(',', '.');
  return /^\d{1,12}(\.\d{1,6})?$/u.test(text) && /[1-9]/u.test(text) ? text : null;
}

/** Where a payment can be looked up: the book does not say the network, and Blockscan finds it among the EVM ones. */
export const paymentUrl = (transaction: string): string =>
  transaction.startsWith('0x') ? `https://blockscan.com/tx/${transaction}` : `https://solscan.io/tx/${transaction}`;
