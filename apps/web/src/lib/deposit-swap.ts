import type {
  DepositSwapCoinView,
  DepositSwapMissingView,
  DepositSwapRouteView,
  DepositSwapTroubleName,
  DepositSwapView,
} from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatAmount, formatDateTime, formatPercent } from './format.ts';
import { swapProvider } from './swap-comparison.ts';

/** The Swap page (ADR 0056): what is swapped for what, and how its quotes read. Every figure is for display. */

/** What the form holds; the addresses belong to the coins, so they move with them. */
export interface SwapDraft {
  readonly sell: string;
  readonly buy: string;
  readonly typed: string;
  /** Who receives the coin bought, and who gets the coin sold back when the swap fails. */
  readonly recipient: string;
  readonly refundTo: string;
  /** A refund goes where the swap would arrive, when both coins can use that address. */
  readonly sameRefund: boolean;
}

const chainOf = (asset: string): string => asset.slice(0, asset.indexOf('/'));

/** Whether one address can hold both coins: on the same network, or on two EVM ones. */
export function shareAddress(sell: string, buy: string): boolean {
  const [from, to] = [chainOf(sell), chainOf(buy)];
  return from === to || (from.startsWith('eip155:') && to.startsWith('eip155:'));
}

const refundsToRecipient = ({ sell, buy, sameRefund }: SwapDraft): boolean => sameRefund && shareAddress(sell, buy);

/** Where a refund goes, as the form stands. */
export const refundOf = (draft: SwapDraft): string => (refundsToRecipient(draft) ? draft.recipient : draft.refundTo);

/** The first two coins, for a start. */
export function firstDraft(coins: readonly DepositSwapCoinView[]): SwapDraft {
  return {
    sell: coins[0]?.asset ?? '',
    buy: coins[1]?.asset ?? '',
    typed: '',
    recipient: '',
    refundTo: '',
    sameRefund: true,
  };
}

/** The other way round. The amount goes: it was in the other coin. */
export const flipped = (draft: SwapDraft): SwapDraft => ({
  ...draft,
  sell: draft.buy,
  buy: draft.sell,
  typed: '',
  recipient: refundOf(draft),
  refundTo: draft.recipient,
});

/** A coin picked for one side; picking the coin of the other side turns the swap round. */
export function withCoin(draft: SwapDraft, side: 'sell' | 'buy', asset: string): SwapDraft {
  if (asset === draft[side]) return draft;
  if (asset === (side === 'sell' ? draft.buy : draft.sell)) return flipped(draft);
  return side === 'sell' ? { ...draft, sell: asset, typed: '' } : { ...draft, buy: asset };
}

/** The coins of one network, or of all, whose symbol or network has what is searched. */
export function coinsLike(
  coins: readonly DepositSwapCoinView[],
  search: string,
  chain: string | null,
): DepositSwapCoinView[] {
  const words = search.toLowerCase().split(/\s+/u).filter(Boolean);
  return coins.filter((coin) => {
    const name = `${coin.symbol} ${coin.network}`.toLowerCase();
    return (chain === null || coin.chain === chain) && words.every((word) => name.includes(word));
  });
}

/** The networks of the coins, each once, in the order they come. */
export function networksOf(coins: readonly DepositSwapCoinView[]): { chain: string; network: string }[] {
  const names = new Map(coins.map(({ chain, network }) => [chain, network]));
  return Array.from(names, ([chain, network]) => ({ chain, network }));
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

/** How long a swap takes and what it costs, in one line: "Arrives in about 14 min · costs $1.24". */
export function shortSummary(
  { cost, seconds }: Pick<DepositSwapRouteView, 'cost' | 'seconds'>,
  sentUsd: string | null,
  format: (usd: string) => string,
): string {
  const time = seconds === null ? 'Time not estimated' : `Arrives in about ${shortTime(seconds)}`;
  if (cost === null) return `${time} · cost unknown`;
  if (Math.abs(Number(cost)) < SAME) return `${time} · at the market price`;
  const usd = shareUsd(cost, sentUsd);
  const amount = usd === null ? formatPercent(String(Math.abs(Number(cost)))) : format(usd);
  return Number(cost) > 0 ? `${time} · costs ${amount}` : `${time} · ${amount} better than the market`;
}

/** From this loss on, in percent, the user is warned before going on. */
const DEAR = 3;

/** What to say of a price that is bad, or that nothing tells apart from a bad one; null when there is no need. */
export function priceWarning(cost: string | null, symbol: string): string | null {
  if (cost === null) {
    return `We do not know the market price of these coins: check that this much ${symbol} is right for you.`;
  }
  if (Number(cost) < DEAR) return null;
  return `This swap loses ${formatPercent(cost)} against the market price. Another amount, or another coin, may cost less.`;
}

/** What to know of the addresses of a network, where there is something to get wrong. */
const ADDRESS_HINTS: ReadonlyMap<string, string> = new Map([
  [
    'bip122:00040fe8ec8471911baa1db1266ea15d',
    'A transparent address, starting with t. Shielded ones do not work here.',
  ],
  ['bip122:000000000000000000651ef99cb9fcbe', 'In the new form, starting with q, p or bitcoincash:'],
  ['cip34:1-764824073', 'Starting with addr1.'],
  ['sui:mainnet', 'Aptos addresses look the same: check that this one is of a Sui wallet.'],
  ['aptos:1', 'Sui addresses look the same: check that this one is of an Aptos wallet.'],
]);

/** What to know before receiving a coin on a network. */
export const receiveHint = (chain: string): string | undefined =>
  chain.startsWith('ton:')
    ? 'A wallet of yours: an exchange also asks for a memo, which a swap cannot send.'
    : ADDRESS_HINTS.get(chain);

/** What a refund address is for, and what to know of its network. */
export function refundHint({ chain, symbol }: Pick<DepositSwapCoinView, 'chain' | 'symbol'>): string {
  const use = `Only used if the swap fails: your ${symbol} comes back here. A wallet of yours, not an exchange.`;
  const known = ADDRESS_HINTS.get(chain);
  return known === undefined ? use : `${use} ${known}`;
}

const REASONS: Readonly<Record<DepositSwapMissingView['reason'], string>> = {
  unsupported: 'does not swap these coins',
  'too-small': 'the amount is too small',
  'too-large': 'the amount is too large right now',
  'no-route': 'no route right now',
  'fee-too-high': 'does not allow a fee this high',
  blocked: 'refused the address',
  rejected: 'no usable quote',
  unavailable: 'did not answer',
  paused: 'keeps failing, tried again in a few minutes',
  off: 'turned off',
};

/** Why each service has no price; those that never have these coins share one line, those turned off another. */
export function missingLines(missing: readonly DepositSwapMissingView[], name: (id: string) => string): string[] {
  const together = (label: string, reason: DepositSwapMissingView['reason']): string[] => {
    const names = missing.filter((m) => m.reason === reason).map((m) => name(m.provider));
    return names.length === 0 ? [] : [`${label}: ${names.join(', ')}.`];
  };
  return [
    ...missing
      .filter(({ reason }) => reason !== 'unsupported' && reason !== 'off')
      .map((m) => `${name(m.provider)}: ${REASONS[m.reason]}.`),
    ...together('Not for these coins', 'unsupported'),
    ...together('Turned off', 'off'),
  ];
}

/** Why nobody quotes the swap: what the user can change comes first. */
export function noRouteText(missing: readonly DepositSwapMissingView[]): string {
  const has = (reason: DepositSwapMissingView['reason']): boolean => missing.some((m) => m.reason === reason);
  if (has('too-small')) return 'This amount is too small to swap: try a larger one.';
  if (has('too-large')) return 'This amount is too large right now: try a smaller one.';
  if (has('fee-too-high')) return 'No service leaves us this much on this swap: lower our fee.';
  if (has('unavailable') || has('paused')) return 'The swap services did not answer: this page asks again in a minute.';
  if (has('off')) return 'The providers of these two coins are turned off: choose them in Operator.';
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

/** "0.02 BTC". */
export const amountOf = (units: string, coin: DepositSwapCoinView): string =>
  `${formatAmount(fromBaseUnits(units, coin.decimals))} ${coin.symbol}`;

/** What the least that arrives is worth as a promise. */
export const leastNote = (pricedOnArrival: boolean, symbol: string): string =>
  pricedOnArrival ? 'Today’s estimate: set for good when your deposit arrives' : `or your ${symbol} comes back`;

const TROUBLES: Readonly<Record<DepositSwapTroubleName, string>> = {
  'price-moved': 'The price moved too much before it was swapped.',
  'wrong-amount': 'The amount that arrived was not the one agreed.',
  'wrong-coin': 'Another coin, or another network, was used for the deposit.',
  'too-late': 'The deposit arrived too late.',
  blocked: 'The service stopped it for a check.',
  'refund-stuck': 'The service could not send the refund by itself.',
  other: 'The service gave no clear reason.',
};

/** The service has not answered for a while: what the page shows may be old. */
function silence({ provider, status: { silent, readAt } }: DepositSwapView): string | null {
  if (!silent) return null;
  const service = swapProvider(provider);
  return readAt === null
    ? `${service} has not told us anything yet.`
    : `${service} has not answered since ${formatDateTime(readAt)}.`;
}

/** What happened, in one line. */
function stageLine(swap: DepositSwapView, sell: DepositSwapCoinView, buy: DepositSwapCoinView): string {
  const { stage, delivered, refunded } = swap.status;
  switch (stage) {
    case 'waiting':
      return swap.depositAddress === null ? 'No deposit seen, and the address is closed' : 'Waiting for your deposit';
    case 'incomplete':
      return 'Less than agreed arrived: it goes back to your refund address, it can take a few days';
    case 'received':
      return 'Deposit seen: waiting for the network to confirm it';
    case 'swapping':
      return 'Swapping';
    case 'refunding':
      return `Not swapped: your ${sell.symbol} is on its way back`;
    case 'delivered':
      return delivered === null ? 'Delivered' : `Delivered: ${amountOf(delivered, buy)}`;
    case 'refunded':
      return refunded === null ? 'Refunded' : `Refunded: ${amountOf(refunded, sell)}`;
    case 'failed':
      return `Stopped: write to ${swapProvider(swap.provider)} with the reference`;
    case 'expired':
      return 'Nothing arrived';
  }
}

export interface SwapStatusText {
  readonly line: string;
  readonly tone: 'quiet' | 'moving' | 'good' | 'warning';
  /** Why, what to do, or that the news may be old. */
  readonly notes: readonly string[];
}

function toneOf({ stage, late }: DepositSwapView['status']): SwapStatusText['tone'] {
  if (stage === 'delivered') return 'good';
  if (late || stage === 'failed' || stage === 'incomplete' || stage === 'refunding') return 'warning';
  return stage === 'received' || stage === 'swapping' ? 'moving' : 'quiet';
}

/** Where a swap stands, as the page tells it. */
export function swapStatusText(
  swap: DepositSwapView,
  sell: DepositSwapCoinView,
  buy: DepositSwapCoinView,
): SwapStatusText {
  const { trouble, late, stage } = swap.status;
  const notes = [
    trouble === null || stage === 'delivered' ? null : TROUBLES[trouble],
    late ? 'Slower than expected. If nothing arrives, write to the service with the reference.' : null,
    silence(swap),
  ].filter((note) => note !== null);
  return { line: stageLine(swap, sell, buy), tone: toneOf(swap.status), notes };
}

/** Whether the user may have to give the reference to the service. */
export const needsReference = ({ status }: DepositSwapView): boolean => status.late || status.stage === 'failed';

/** "0.75" as basis points; null when it is not a percentage we may keep. */
export function feeBps(typed: string, maxBps: number): number | null {
  const text = typed.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/u.test(text)) return null;
  const bps = Math.round(Number(text) * 100);
  return bps <= maxBps ? bps : null;
}
