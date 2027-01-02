import type {
  DepositSwapCoinView,
  DepositSwapMissingView,
  DepositSwapRouteView,
  DepositSwapTroubleName,
  DepositSwapView,
} from '@defigents/api-contract';
import { fromBaseUnits } from './agents-send.ts';
import { formatAmount, formatDateTime, formatPercent, formatUsdFine } from './format.ts';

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

type Traded = Pick<DepositSwapCoinView, 'asset' | 'takenBy' | 'deliveredBy'>;

/** Whether one service takes the first coin and delivers the second. */
export const canSwap = (from: Traded, to: Traded): boolean =>
  from.asset !== to.asset && from.takenBy.some((provider) => to.deliveredBy.includes(provider));

/** The first two coins that can be swapped, for a start. */
export function firstDraft(coins: readonly DepositSwapCoinView[]): SwapDraft {
  const sell = coins.find((coin) => coin.takenBy.length > 0) ?? coins[0];
  const buy = coins.find((coin) => sell !== undefined && canSwap(sell, coin)) ?? coins[1];
  return {
    sell: sell?.asset ?? '',
    buy: buy?.asset ?? '',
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

export type SwapSide = 'sell' | 'buy';

/** The draft when its coins can be swapped, or with the first coin that can on the side that was not picked. */
function settled(draft: SwapDraft, picked: SwapSide, coins: readonly Traded[]): SwapDraft | undefined {
  const [sell, buy] = [draft.sell, draft.buy].map((asset) => coins.find((coin) => coin.asset === asset));
  if (sell && buy && canSwap(sell, buy)) return draft;
  // The address was for the coin that goes.
  if (picked === 'sell') {
    const other = sell && coins.find((coin) => canSwap(sell, coin));
    return other && { ...draft, buy: other.asset, recipient: '' };
  }
  const other = buy && coins.find((coin) => canSwap(coin, buy));
  return other && { ...draft, sell: other.asset, typed: '', refundTo: '' };
}

/**
 * A coin picked for one side; picking the coin of the other side turns the swap round. Where the two cannot be
 * swapped the other side changes too: the page never stands on a pair without a route.
 */
export function withCoin(draft: SwapDraft, side: SwapSide, asset: string, coins: readonly Traded[]): SwapDraft {
  if (asset === draft[side]) return draft;
  if (asset === (side === 'sell' ? draft.buy : draft.sell)) return settled(flipped(draft), side, coins) ?? draft;
  const next = side === 'sell' ? { ...draft, sell: asset, typed: '' } : { ...draft, buy: asset };
  return settled(next, side, coins) ?? draft;
}

/** The contract of a token; null for a network's own coin. */
export function contractOf(asset: string): string | null {
  const [, name = ''] = asset.split('/');
  return name.startsWith('slip44:') ? null : decodeURIComponent(name.slice(name.indexOf(':') + 1));
}

type Named = Pick<DepositSwapCoinView, 'asset' | 'symbol' | 'network' | 'verified'>;

const wordsOf = (search: string): string[] => search.toLowerCase().split(/\s+/u).filter(Boolean);
const lower = ({ symbol, network }: Named): { symbol: string; network: string } => ({
  symbol: symbol.toLowerCase(),
  network: network.toLowerCase(),
});

/** Whether a search names coins, and not only a network: "eth" is ETH everywhere, not all there is on Ethereum. */
function namesCoins(coins: readonly Named[], search: string, words: readonly string[]): boolean {
  const names = coins.map(lower);
  if (names.some(({ network }) => network === search.trim().toLowerCase())) return false;
  return names.some(({ symbol }) => words.some((word) => symbol.startsWith(word)));
}

/** How close a symbol is to what is searched: the same, one that starts with it, one that has it, or none. */
function distance(symbol: string, words: readonly string[]): number {
  if (words.includes(symbol)) return 0;
  if (words.some((word) => symbol.startsWith(word))) return 1;
  return words.some((word) => symbol.includes(word)) ? 2 : 3;
}

/**
 * The coins searched, the closest first: by symbol, with the network to narrow them ("usdc arb"), or all those of a
 * network by its name. A contract finds its token, the only way for one nobody vouches for: its name could be that
 * of another.
 */
export function coinsLike<T extends Named>(coins: readonly T[], search: string): readonly T[] {
  const words = wordsOf(search);
  if (words.length === 0) return coins.filter((coin) => coin.verified);
  const contract = search.trim().toLowerCase();
  const token = coins.filter((coin) => contractOf(coin.asset)?.toLowerCase() === contract);
  if (token.length > 0) return token;
  const vouched = coins.filter((coin) => coin.verified);
  const bySymbol = namesCoins(vouched, search, words);
  const found = vouched.flatMap((coin) => {
    const { symbol, network } = lower(coin);
    const fits = words.every((word) => symbol.includes(word) || network.includes(word));
    const far = distance(symbol, words);
    return fits && (far < 3 || !bySymbol) ? [{ coin, far }] : [];
  });
  return found.toSorted((a, b) => a.far - b.far).map(({ coin }) => coin);
}

/**
 * Of the tokens a service found, those that are what is searched: it also looks in descriptions. A contract is not a
 * name, and is found by nobody else.
 */
export function tokensLike<T extends Named & { readonly fullName: string | null }>(
  tokens: readonly T[],
  search: string,
): readonly T[] {
  const words = wordsOf(search);
  const contract = search.trim().toLowerCase();
  return tokens.filter(({ asset, symbol, network, fullName }) => {
    if (contractOf(asset)?.toLowerCase() === contract) return true;
    const names = `${symbol} ${fullName ?? ''}`.toLowerCase();
    const inName = words.some((word) => names.includes(word));
    return inName && words.every((word) => names.includes(word) || network.toLowerCase().includes(word));
  });
}

/** The networks of the coins, each once, in the order they come. */
export function networksOf(
  coins: readonly Pick<DepositSwapCoinView, 'chain' | 'network'>[],
): { chain: string; network: string }[] {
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

/** How long a swap takes, in one line: "Arrives in about 14 min". */
export const shortSummary = ({ seconds }: Pick<DepositSwapRouteView, 'seconds'>): string =>
  seconds === null ? 'Time not estimated' : `Arrives in about ${shortTime(seconds)}`;

/** Who receives, once their address is known to be good: only on Solana does it change what the swap costs. */
export const quotedRecipient = (
  { chain }: Pick<DepositSwapCoinView, 'chain'>,
  typed: string,
  valid: boolean | undefined,
): { readonly recipient?: string } =>
  valid === true && chain.startsWith('solana:') ? { recipient: typed.trim() } : {};

/** From this loss on, in percent, the user is warned before going on. */
const DEAR = 3;

/**
 * What to say of a price that is bad, or that nothing tells apart from a bad one; null when there is no need. Our own
 * fee is left out: it is the same on every route, and with another amount or another coin it would not change.
 */
export function priceWarning(
  { cost, kept }: Pick<DepositSwapRouteView, 'cost' | 'kept'>,
  symbol: string,
): string | null {
  if (cost === null) {
    return `We do not know the market price of these coins: check that this much ${symbol} is right for you.`;
  }
  if (Number(cost) - Number(kept) < DEAR) return null;
  return 'The price of this swap is worse than usual. Another amount, or another coin, may get a better one.';
}

/** Whether another coin has the same name on the same network: only the contract tells them apart. */
export const hasNamesake = (
  { asset, symbol, chain }: Pick<DepositSwapCoinView, 'asset' | 'symbol' | 'chain'>,
  coins: readonly DepositSwapCoinView[],
): boolean =>
  coins.some((c) => c.asset !== asset && c.chain === chain && c.symbol.toLowerCase() === symbol.toLowerCase());

/** What to know before receiving a token that could be taken for another; null when there is no such risk. */
export function tokenWarning(coin: DepositSwapCoinView, coins: readonly DepositSwapCoinView[]): string | null {
  const { symbol, network, verified } = coin;
  const compare = `Compare its contract on ${network} with the one on the project’s own site.`;
  if (!verified) {
    return `Nobody vouches for this ${symbol}: anyone can make a token with a known name, and some can never be sold again. ${compare}`;
  }
  return hasNamesake(coin, coins) ? `There is more than one ${symbol} on ${network}. ${compare}` : null;
}

/** What to know of the addresses of a network, where there is something to get wrong. */
const ADDRESS_HINTS: ReadonlyMap<string, string> = new Map([
  [
    'bip122:00040fe8ec8471911baa1db1266ea15d',
    'A transparent address, starting with t. Shielded ones do not work here.',
  ],
  ['bip122:000000000000000000651ef99cb9fcbe', 'In the new form, starting with q, p or bitcoincash:'],
  ['cip34:1-764824073', 'Starting with addr1.'],
  ['near:mainnet', 'A name that already exists, ending in .near or .tg, or the 64 characters of an account.'],
  ['starknet:SN_MAIN', 'All of it: 0x and 64 characters. Not the address of an Ethereum wallet.'],
  ['sui:mainnet', 'Aptos addresses look the same: check that this one is of a Sui wallet.'],
  ['aptos:1', 'Sui addresses look the same: check that this one is of an Aptos wallet.'],
]);

/** Where exchanges tell their clients apart by more than an address, which a swap cannot send. */
const TAGGED: ReadonlyMap<string, string> = new Map([
  ['ton:-239', 'A wallet of yours: an exchange also asks for a memo, which a swap cannot send.'],
  ['xrpl:0', 'A wallet of yours: an exchange also asks for a tag, which a swap cannot send.'],
  [
    'stellar:pubnet',
    'A wallet of yours: an exchange also asks for a memo, which a swap cannot send. To receive USDC, add it to the wallet first.',
  ],
]);

/** What to know before receiving a coin on a network. */
export const receiveHint = (chain: string): string | undefined => TAGGED.get(chain) ?? ADDRESS_HINTS.get(chain);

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

/** What is typed, to read a minimum in: the coin sent and the dollars of one. */
interface SentCoin {
  readonly coin: Pick<DepositSwapCoinView, 'symbol' | 'decimals'>;
  readonly priceUsd: string | null;
}

/** Three digits, rounded up: the amount shown must be enough. */
function roundedUp(value: number): number {
  const step = 10 ** (Math.floor(Math.log10(value)) - 2);
  return Number((Math.ceil(value / step - 1e-9) * step).toPrecision(3));
}

/** The smallest minimum the services tell, "354 TRX ($100)"; null when none does. */
function leastTaken(missing: readonly DepositSwapMissingView[], { coin, priceUsd }: SentCoin): string | null {
  const price = Number(priceUsd ?? '0');
  const minimums = missing
    .flatMap(({ minimum }) => (minimum === undefined ? [] : [minimum]))
    .map((minimum) => {
      if ('usd' in minimum) {
        const usd = Number(minimum.usd);
        return { usd, coins: price > 0 ? usd / price : null };
      }
      const coins = Number(fromBaseUnits(minimum.units, coin.decimals));
      return { usd: price > 0 ? coins * price : null, coins };
    });
  // Without a price the two kinds cannot be compared: the first one told is as good as any.
  const [least] = minimums.toSorted((a, b) => (a.usd === null || b.usd === null ? 0 : a.usd - b.usd));
  if (least === undefined) return null;
  const usd = least.usd === null ? null : formatUsdFine(String(least.usd));
  if (least.coins === null || least.coins <= 0) return usd;
  const coins = `${formatAmount(String(roundedUp(least.coins)))} ${coin.symbol}`;
  return usd === null ? coins : `${coins} (${usd})`;
}

/** Why nobody quotes the swap: what the user can change comes first. */
export function noRouteText(missing: readonly DepositSwapMissingView[], sent: SentCoin): string {
  const has = (reason: DepositSwapMissingView['reason']): boolean => missing.some((m) => m.reason === reason);
  if (has('too-small')) {
    const least = leastTaken(missing, sent);
    return least === null
      ? 'This amount is too small to swap: try a larger one.'
      : `This amount is too small: the minimum for this swap is about ${least} right now.`;
  }
  if (has('too-large')) return 'This amount is too large right now: try a smaller one.';
  if (has('unavailable') || has('paused')) return 'The prices did not arrive: this page asks again in a minute.';
  return 'Nobody swaps these two coins right now.';
}

/** The route the user is offered: the best that can be opened. They come with the best for the user first. */
export const bestRoute = (routes: readonly DepositSwapRouteView[]): DepositSwapRouteView | undefined =>
  routes.find((route) => route.opens) ?? routes[0];

/** Why the swap cannot be confirmed yet, or null when it can. */
export function notReady(state: {
  readonly route: DepositSwapRouteView | undefined;
  /** Whether each address is good for its network; undefined while empty or not checked yet. */
  readonly recipient: boolean | undefined;
  readonly refundTo: boolean | undefined;
}): string | null {
  if (state.route === undefined) return 'Type how much to send';
  if (!state.route.opens) return 'This swap cannot be done from here yet';
  if (state.recipient !== true) return 'Add where to receive';
  if (state.refundTo !== true) return 'Add a refund address';
  return null;
}

/** "0.02 BTC". */
export const amountOf = (units: string, coin: Pick<DepositSwapCoinView, 'symbol' | 'decimals'>): string =>
  `${formatAmount(fromBaseUnits(units, coin.decimals))} ${coin.symbol}`;

/** What the least that arrives is worth as a promise. */
export const leastNote = (pricedOnArrival: boolean, symbol: string): string =>
  pricedOnArrival ? 'Today’s estimate: set for good when your deposit arrives' : `or your ${symbol} comes back`;

const TROUBLES: Readonly<Record<DepositSwapTroubleName, string>> = {
  'price-moved': 'The price moved too much before it was swapped.',
  'wrong-amount': 'The amount that arrived was not the one agreed.',
  'wrong-coin': 'Another coin, or another network, was used for the deposit.',
  'too-late': 'The deposit arrived too late.',
  blocked: 'It was stopped for a check.',
  'refund-stuck': 'The refund could not be sent by itself.',
  other: 'No clear reason was given.',
};

/** Where it reads differently when the address is ours. */
const OUR_TROUBLES: Partial<Readonly<Record<DepositSwapTroubleName, string>>> = {
  'price-moved': 'For ten minutes no price reached the least you were shown.',
  'wrong-coin': 'Another coin was sent to this address. It is not lost: we send it back by hand.',
  other: 'The network refused the swap more than once.',
};

/**
 * What to know before the address is made: who holds the coins meanwhile, and what can happen to them. Which service it
 * is stays on the operator's page, like everywhere here; that it is not us is always said.
 */
export const custodyNote = (signed: boolean): string =>
  signed
    ? 'Check both addresses: a swap cannot be undone. While it swaps, your coins are on an address of DeFiGents made for this swap alone. If no price reaches the least shown here, they come back.'
    : 'Check both addresses: a swap cannot be undone. While it swaps, a service we use holds your coins, not DeFiGents, and it may stop them for a check.';

/** Before the address is made, where the amount itself will name the swap. */
export const EXACT_AMOUNT_SOON =
  'The amount to send is told with the address: a little less than this one, with its last figures chosen for your swap.';

/** What happens when another amount arrives, as when an exchange takes its fee out of it. */
export function shortfallNote({ signed, exactAmount }: Pick<DepositSwapView, 'signed' | 'exactAmount'>): string {
  const exchange = 'From an exchange, check that its withdrawal fee is not taken out of the amount';
  if (!exactAmount) {
    return `${exchange}: if less arrives, it ${signed ? 'comes' : 'may come'} back instead of being swapped.`;
  }
  return `Every figure counts: the last ones tell whose deposit it is. Any other amount, even a larger one, is not swapped: it may come back less the network’s cost, or be lost. ${exchange}.`;
}

/** No news for a while: what the page shows may be old. */
function silence({ signed, status: { silent, readAt } }: DepositSwapView): string | null {
  if (!silent) return null;
  if (signed) return 'We have not been able to look at it for a while: it goes on by itself as soon as we can.';
  return readAt === null ? 'No news of it yet.' : `No news of it since ${formatDateTime(readAt)}.`;
}

function waitingLine({ fromGasWallet, depositAddress }: DepositSwapView): string {
  if (fromGasWallet) return 'On its way from the gas wallet';
  return depositAddress === null ? 'No deposit seen, and the address is closed' : 'Waiting for your deposit';
}

/** What happened, in one line. */
function stageLine(swap: DepositSwapView, sell: DepositSwapCoinView, buy: DepositSwapCoinView): string {
  const { stage, delivered, refunded } = swap.status;
  switch (stage) {
    case 'waiting':
      return waitingLine(swap);
    case 'incomplete':
      return swap.signed
        ? 'Less than agreed arrived: send the rest within ten minutes, or it goes back to your refund address'
        : 'Less than agreed arrived: it goes back to your refund address, it can take a few days';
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
      return 'Stopped: write to us with the reference';
    case 'expired':
      return swap.fromGasWallet ? 'Nothing left the gas wallet: start it again' : 'Nothing arrived';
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

function lateNote({ signed, status: { late } }: DepositSwapView): string | null {
  if (!late) return null;
  return signed
    ? 'Slower than expected. There is nothing to do: it goes on by itself, or your coins come back.'
    : 'Slower than expected. If nothing arrives, write to us with the reference.';
}

/** Why it went wrong, where that is still worth telling. */
function troubleNote({ signed, status: { trouble, stage } }: DepositSwapView): string | null {
  if (trouble === null || stage === 'delivered') return null;
  return (signed ? OUR_TROUBLES[trouble] : undefined) ?? TROUBLES[trouble];
}

/** Where a swap stands, as the page tells it. */
export function swapStatusText(
  swap: DepositSwapView,
  sell: DepositSwapCoinView,
  buy: DepositSwapCoinView,
): SwapStatusText {
  const notes = [troubleNote(swap), lateNote(swap), silence(swap)].filter((note) => note !== null);
  return { line: stageLine(swap, sell, buy), tone: toneOf(swap.status), notes };
}

/** Whether the user may have to write to us with the reference. */
export const needsReference = ({ status }: DepositSwapView): boolean => status.late || status.stage === 'failed';

/** "0.75" as basis points; null when it is not a percentage we may keep. */
export function feeBps(typed: string, maxBps: number): number | null {
  const text = typed.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/u.test(text)) return null;
  const bps = Math.round(Number(text) * 100);
  return bps <= maxBps ? bps : null;
}
