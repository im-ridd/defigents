import type { SwapReferralStatus } from '@defigents/api-contract';
import { scaled } from './decimal-text.ts';
import { formatPercent, plural } from './format.ts';

/** Who brings people to Swap gets a part of our fee: how their link and the book read. */

const CODE = /^[a-z2-9]{8}$/u;
/** Of the book: the API takes no finer amount. */
const USD_DECIMALS = 6;
const STORED = 'defigents:swap-referral';

export const referralLink = (origin: string, code: string): string => `${origin}/r/${code}`;

/** The code of the last link somebody came through: this browser puts it on every swap it opens. */
export function keepReferralCode(code: string): void {
  if (!CODE.test(code)) return;
  try {
    window.localStorage.setItem(STORED, code);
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

/** "25%" */
export const sharePercent = (shareBps: number): string => formatPercent(String(shareBps / 100));

const STATUS_NOTES: Readonly<Record<SwapReferralStatus, string | null>> = {
  waiting: 'Waiting for our approval: until then, the swaps made through your link do not count.',
  approved: null,
  refused: 'This link is not approved: the swaps made through it from now on do not count.',
};

/** What to know of a link that does not count; nothing of one that does. */
export const linkNote = (status: SwapReferralStatus): string | null => STATUS_NOTES[status];

/** How somebody stands in the operator's book. */
export function personText(status: SwapReferralStatus, swaps: number): string {
  if (status === 'waiting') return 'Asks for a link';
  const made = plural(swaps, 'swap');
  return status === 'approved' ? made : `Not approved, ${made}`;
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
