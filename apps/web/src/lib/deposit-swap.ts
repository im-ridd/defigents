import type { DepositSwapCoinView, DepositSwapMissingView, DepositSwapRouteView } from '@defigents/api-contract';
import { formatPercent } from './format.ts';

/** The Swap page (ADR 0056): what is swapped for what, and how its quotes read. Every figure is for display. */

/** What the form holds; the addresses belong to the coins, so they move with them. */
export interface SwapDraft {
  readonly sell: string;
  readonly buy: string;
  readonly typed: string;
  /** Who receives the coin bought, and who gets the coin sold back when the swap fails. */
  readonly recipient: string;
  readonly refundTo: string;
}

/** The first two coins, for a start. */
export function firstDraft(coins: readonly DepositSwapCoinView[]): SwapDraft {
  return { sell: coins[0]?.asset ?? '', buy: coins[1]?.asset ?? '', typed: '', recipient: '', refundTo: '' };
}

/** The other way round. The amount goes: it was in the other coin. */
export const flipped = ({ sell, buy, recipient, refundTo }: SwapDraft): SwapDraft => ({
  sell: buy,
  buy: sell,
  typed: '',
  recipient: refundTo,
  refundTo: recipient,
});

/** A coin picked for one side; picking the coin of the other side turns the swap round. */
export function withCoin(draft: SwapDraft, side: 'sell' | 'buy', asset: string): SwapDraft {
  if (asset === draft[side]) return draft;
  if (asset === (side === 'sell' ? draft.buy : draft.sell)) return flipped(draft);
  return side === 'sell' ? { ...draft, sell: asset, typed: '' } : { ...draft, buy: asset };
}

/** "40 s", "12 min". */
export const shortTime = (seconds: number): string =>
  seconds < 90 ? `${String(Math.max(1, Math.round(seconds)))} s` : `${String(Math.round(seconds / 60))} min`;

/** "About 40 seconds", "About 12 minutes". */
export function arrivalTime(seconds: number | null): string {
  if (seconds === null) return 'Not estimated';
  if (seconds < 90) return `About ${String(Math.max(2, Math.round(seconds)))} seconds`;
  return `About ${String(Math.round(seconds / 60))} minutes`;
}

/** What a percentage of the amount sent is worth, in dollars; null without a price. */
export function shareUsd(percent: string, sentUsd: string | null): string | null {
  return sentUsd === null ? null : String((Math.abs(Number(percent)) * Number(sentUsd)) / 100);
}

/** Below this, in percent, a swap gives what the market does. */
const SAME = 0.005;

/** What the user gets against the market price, with its sign: "−0.42%", "+0.09%"; "0%" when it is the same. */
export function marketGap(cost: string): string {
  const value = Number(cost);
  if (Math.abs(value) < SAME) return '0%';
  return `${value > 0 ? '−' : '+'}${formatPercent(String(Math.abs(value)))}`;
}

/** The same gap in dollars: "−$4.20", "+$0.90"; null without a price. */
export function marketGapUsd(cost: string, sentUsd: string | null, format: (usd: string) => string): string | null {
  const usd = shareUsd(cost, sentUsd);
  if (usd === null) return null;
  const sign = Number(cost) > 0 ? '−' : '+';
  return Math.abs(Number(cost)) < SAME ? format('0') : `${sign}${format(usd)}`;
}

const REASONS: Readonly<Record<DepositSwapMissingView['reason'], string>> = {
  unsupported: 'does not swap these coins',
  'too-small': 'the amount is too small',
  'too-large': 'the amount is too large right now',
  'no-route': 'no route right now',
  blocked: 'refused the address',
  rejected: 'no usable quote',
  unavailable: 'did not answer',
};

export const missingReason = ({ reason }: DepositSwapMissingView): string => REASONS[reason];

/** Why nobody quotes the swap: what the user can change comes first. */
export function noRouteText(missing: readonly DepositSwapMissingView[]): string {
  const has = (reason: DepositSwapMissingView['reason']): boolean => missing.some((m) => m.reason === reason);
  if (has('too-small')) return 'This amount is too small to swap: try a larger one.';
  if (has('too-large')) return 'This amount is too large right now: try a smaller one.';
  if (has('unavailable')) return 'The swap services did not answer: this page asks again in a minute.';
  return 'Nobody swaps these two coins right now.';
}

/** The route the user is offered: the best that can be opened. They come with the best for the user first. */
export const bestRoute = (routes: readonly DepositSwapRouteView[]): DepositSwapRouteView | undefined =>
  routes.find((route) => route.opens) ?? routes[0];

/** Why the swap cannot be confirmed yet, or null when it can. */
export function notReady(state: {
  readonly route: DepositSwapRouteView | undefined;
  readonly withFee: boolean;
  /** Whether each address is good for its network; undefined while empty or not checked yet. */
  readonly recipient: boolean | undefined;
  readonly refundTo: boolean | undefined;
}): string | null {
  if (state.route === undefined) return 'Type how much to send';
  if (!state.route.opens) return 'No service can do this swap from here yet';
  if (state.recipient !== true) return 'Add where to receive';
  if (state.refundTo !== true) return 'Add a refund address';
  return state.withFee ? 'Set our fee back to none first' : null;
}
