import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { decimalsOf, isPositive, scaled, unscaled } from './decimal-text.ts';
import { exitsOf, type ExitDraft, type ExitFrame } from './exit-draft.ts';
import { formatAmount, formatDateTime, formatPrice, formatUsd } from './format.ts';

/**
 * Manual trading on a venue (Agents 3-6b, 3-7a), the parts the page computes: sizes from a USDC
 * value, estimates shown before the passkey, and how orders read. The API checks everything again,
 * exactly.
 */

const LIVE: ReadonlySet<TradeOrderView['status']> = new Set([
  'pending',
  'submitted',
  'open',
  'partially_filled',
  'unknown',
]);

/** The engine may still send, or the venue still holds, this order. */
export function isLive(order: TradeOrderView): boolean {
  return LIVE.has(order.status);
}

/** `venue:hyperliquid/perp:BTC` → `BTC`. */
export function coinOf(market: string): string {
  return market.split(':').at(-1) ?? market;
}

/** How many coins a USDC value buys at `mark`, rounded down to the lot; null when it is none. */
export function sizeFromValue(value: string, mark: string, lot: string): string | null {
  const sizeDecimals = decimalsOf(lot);
  const markDecimals = decimalsOf(mark);
  const amount = scaled(value, sizeDecimals + markDecimals);
  const price = scaled(mark, markDecimals);
  const step = scaled(lot, sizeDecimals);
  if (amount === null || price === null || step === null || price === 0n || step === 0n) return null;
  const units = amount / price;
  const size = units - (units % step);
  return size > 0n ? unscaled(size, sizeDecimals) : null;
}

/** A size typed in coins, cut to the lot; null when it is none. */
export function sizeFromCoins(typed: string, lot: string): string | null {
  const decimals = decimalsOf(lot);
  const units = scaled(typed, decimals);
  const step = scaled(lot, decimals);
  if (units === null || step === null || step === 0n) return null;
  const size = units - (units % step);
  return size > 0n ? unscaled(size, decimals) : null;
}

export interface TicketDraft {
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  /** Coins, already cut to the lot. */
  size: string;
  /** The limit, for a limit order. */
  price: string;
  leverage: number;
  exits: ExitDraft;
}

/** What a ticket opens with when it comes from somewhere else (a trade idea): an order at the market, still to confirm. */
export interface TicketStart {
  readonly market: string;
  readonly side: 'buy' | 'sell';
  /** Its value in USDC. */
  readonly amount: string;
  readonly exits: ExitDraft;
}

export interface TicketEstimate {
  /** The price the order may pay or take at worst: the limit, or the mark moved by the slippage. */
  price: number;
  /** What the order is worth at that price, in USDC, and the margin it takes at its leverage. */
  value: number;
  margin: number;
  /**
   * Where it is expected to fill (3-10i): the mark for a market order, which fills at the book's
   * best prices; the limit for a limit order. With the value and the margin at that price.
   */
  expected: number;
  expectedValue: number;
  expectedMargin: number;
}

export function estimateTicket(draft: TicketDraft, mark: string, slippageBps: number): TicketEstimate | null {
  const size = Number(draft.size);
  const slip = (draft.side === 'buy' ? 1 : -1) * (slippageBps / 10_000);
  const expected = draft.type === 'limit' ? Number(draft.price) : Number(mark);
  const price = draft.type === 'limit' ? expected : expected * (1 + slip);
  if (!isPositive(size) || !isPositive(price)) return null;
  const leverage = Math.max(draft.leverage, 1);
  const value = size * price;
  const expectedValue = size * expected;
  return {
    price,
    value,
    margin: value / leverage,
    expected,
    expectedValue,
    expectedMargin: expectedValue / leverage,
  };
}

/** What the exits of an order are measured against: where it starts. Null while that is unknown. */
export function ticketFrame(
  draft: Pick<TicketDraft, 'side' | 'type' | 'size' | 'price'>,
  market: Pick<VenueMarketView, 'mark' | 'price' | 'minNotional'>,
): ExitFrame | null {
  const start = Number(draft.type === 'limit' ? draft.price : market.mark);
  if (!isPositive(start)) return null;
  const size = Number(draft.size);
  return {
    long: draft.side === 'buy',
    from: start,
    now: start,
    size: isPositive(size) ? size : null,
    rule: market.price,
    minNotional: Number(market.minNotional),
  };
}

/** What the account has for the order's margin (3-10g): its free margin and its position on the market. */
export interface TicketFunds {
  /** In USDC. */
  free: string;
  position: Pick<VenuePositionView, 'side' | 'size' | 'leverage'> | undefined;
  /** The venue does not lower the leverage of an open position (`PerpVenue.leverageOnlyUp`). */
  leverageOnlyUp: boolean;
  /** An order against the position takes from it (`PerpVenue.nets`). */
  nets: boolean;
}

/** The leverage is under that of the position held, where it can only go up. */
function leverageProblem(leverage: number, { position, leverageOnlyUp }: TicketFunds): string | undefined {
  const held = Number(position?.leverage ?? 0);
  if (!leverageOnlyUp || leverage >= held) return undefined;
  return `With this position open the leverage can only go up: choose at least ${String(held)}x`;
}

/** The order is the other way of the position held. */
export function goesAgainst(
  { side }: Pick<TicketDraft, 'side'>,
  position: Pick<VenuePositionView, 'side'> | undefined,
): boolean {
  return position !== undefined && (position.side === 'long') !== (side === 'buy');
}

/**
 * The margin the order takes at its leverage, in USDC: none for the part that closes a position
 * held the other way, which frees margin instead.
 */
export function marginNeeded(
  draft: Pick<TicketDraft, 'side' | 'size' | 'leverage'>,
  estimate: Pick<TicketEstimate, 'price'>,
  position: Pick<VenuePositionView, 'side' | 'size'> | undefined,
): number {
  const size = Number(draft.size);
  const closing = position !== undefined && goesAgainst(draft, position) ? Math.min(Number(position.size), size) : 0;
  return ((size - closing) * estimate.price) / Math.max(draft.leverage, 1);
}

/** What the account cannot do for the order: its margin, or its leverage with the position held. */
function fundsProblem(draft: TicketDraft, estimate: TicketEstimate, funds: TicketFunds): string | undefined {
  if (!funds.nets && goesAgainst(draft, funds.position)) {
    return 'This would open a second position, against the one open on this market: close that one, or part of it, instead';
  }
  const margin = marginNeeded(draft, estimate, funds.position);
  if (margin > Number(funds.free)) {
    return `Needs about ${formatUsd(String(margin))} of margin and ${formatUsd(funds.free)} is free: lower the size or raise the leverage`;
  }
  return leverageProblem(draft.leverage, funds);
}

/** What stops the order before it is sent, or nothing: the API and the venue check again, exactly. */
export function ticketProblem(
  draft: TicketDraft,
  market: VenueMarketView,
  estimate: TicketEstimate | null,
  maxValue: string,
  funds?: TicketFunds,
): string | undefined {
  if (estimate === null) return draft.type === 'limit' ? 'Enter a size and a price' : 'Enter a size';
  if (estimate.value < Number(market.minNotional)) return `An order must be worth at least ${market.minNotional} USDC`;
  if (estimate.value > Number(maxValue)) return `An order may be worth at most ${maxValue} USDC for now`;
  const lacking = funds === undefined ? undefined : fundsProblem(draft, estimate, funds);
  if (lacking !== undefined) return lacking;
  const frame = ticketFrame(draft, market);
  if (frame === null) return 'This market has no price right now';
  const exits = exitsOf(draft.exits, frame, new Date());
  return 'problem' in exits ? exits.problem : undefined;
}

/** How far the mark is from the liquidation price, in percent of the mark; null without one. */
export function liquidationDistance(position: VenuePositionView, mark: string | null | undefined): number | null {
  if (position.liquidationPrice === null || mark === null || mark === undefined) return null;
  const now = Number(mark);
  const liquidation = Number(position.liquidationPrice);
  if (!isPositive(now)) return null;
  const gap = position.side === 'long' ? now - liquidation : liquidation - now;
  return Math.max(0, (gap / now) * 100);
}

const TYPE_LABEL: Readonly<Record<TradeOrderView['type'], string>> = {
  market: 'Market',
  limit: 'Limit',
  'take-profit': 'Take profit',
  stop: 'Stop loss',
  trailing: 'Trailing stop',
  breakeven: 'Break-even stop',
  'time-exit': 'Close',
};

export function orderTypeLabel(order: TradeOrderView): string {
  if (order.type === 'limit' && order.reduceOnly) return 'Limit close';
  return TYPE_LABEL[order.type];
}

/** The exits the engine keeps itself, through a stop or a close it places on the venue. */
export function isManaged(order: TradeOrderView): boolean {
  return order.type === 'trailing' || order.type === 'breakeven' || order.type === 'time-exit';
}

function priceText(value: string | null): string {
  return value === null ? '—' : formatPrice(value);
}

function stopNow(order: TradeOrderView): string {
  return order.currentStop === null ? '' : ` · stop now ${formatPrice(order.currentStop)}`;
}

/** What follows the type: its price, its distance, its time. */
export function orderDetail(order: TradeOrderView): string {
  switch (order.type) {
    case 'market':
      return '';
    case 'limit':
      return `at ${priceText(order.price)}`;
    case 'take-profit':
    case 'stop':
      return `at ${priceText(order.triggerPrice)}`;
    case 'trailing': {
      const trail = order.trailing;
      if (trail === null) return '';
      const distance = trail.unit === 'bps' ? `${Number(trail.value) / 100}%` : formatUsd(trail.value);
      const start = trail.activationPrice === null ? '' : ` from ${formatPrice(trail.activationPrice)}`;
      return `${distance} behind${start}${stopNow(order)}`;
    }
    case 'breakeven':
      return `after +${(order.breakevenAfterBps ?? 0) / 100}%${stopNow(order)}`;
    case 'time-exit':
      return `at ${formatDateTime(order.closeAt)}`;
  }
}

/**
 * Who moves a live trailing stop (ADR 0058): the exchange, with the distance in dollars where it takes
 * no percentage, or the app where the exchange's went away and for the bots.
 */
export function trailKeeper(order: TradeOrderView, carrier: TradeOrderView | undefined): string {
  if (order.type !== 'trailing' || !isLive(order) || carrier === undefined) return '';
  if (carrier.type !== 'trailing') return carrier.type === 'stop' ? 'moved by the app' : '';
  const asked = carrier.trailing;
  const inDollars = asked !== null && asked.unit === 'price' && order.trailing?.unit === 'bps';
  return inDollars ? `held by the exchange, ${formatUsd(asked.value)} behind` : 'held by the exchange';
}

const entryOf = (order: TradeOrderView): string | null => order.parentId ?? order.managedBy;

/**
 * The orders another one took the place of at a new price (Agents 8-4d), with the exits that went
 * along with them: not rows of their own, unless they did part of their work first.
 */
function takenOver(orders: readonly TradeOrderView[]): ReadonlySet<string> {
  const moving = new Set(orders.flatMap((o) => (o.replaces !== null && isLive(o) ? [o.replaces] : [])));
  const replaced = new Set(orders.flatMap((o) => (o.replaces === null ? [] : [o.replaces])));
  const isOver = (o: TradeOrderView): boolean =>
    isLive(o) ? moving.has(o.id) : replaced.has(o.id) && o.status === 'cancelled' && Number(o.filled) === 0;
  const gone = new Set(orders.filter(isOver).map((o) => o.id));
  const wentAlong = orders.filter((o) => gone.has(entryOf(o) ?? '') && Number(o.filled) === 0);
  return new Set([...gone, ...wentAlong.map((o) => o.id)]);
}

/**
 * Orders as the list shows them: the stops and closes the engine placed for a managed exit are not
 * rows of their own; the exit shows the latest one's timings. An order moved to another price is one
 * row, the new one.
 */
export function groupOrders(orders: readonly TradeOrderView[]): {
  rows: TradeOrderView[];
  latestCarrier: ReadonlyMap<string, TradeOrderView>;
} {
  const managed = new Set(orders.filter(isManaged).map((o) => o.id));
  const gone = takenOver(orders);
  const latestCarrier = new Map<string, TradeOrderView>();
  const rows: TradeOrderView[] = [];
  // Newest first: the first carrier met is the latest.
  for (const order of orders) {
    if (order.managedBy !== null && managed.has(order.managedBy)) {
      if (!latestCarrier.has(order.managedBy)) latestCarrier.set(order.managedBy, order);
    } else if (!gone.has(order.id)) {
      rows.push(order);
    }
  }
  return { rows, latestCarrier };
}

/** The entry this order goes with, while that has not filled yet. */
export function waitedEntry(order: TradeOrderView, orders: readonly TradeOrderView[]): TradeOrderView | undefined {
  const entryId = entryOf(order);
  return entryId === null ? undefined : orders.find((o) => o.id === entryId && !isManaged(o) && isLive(o));
}

/** The price an order waits for, the one that can be changed; null when it has none of its own. */
export function waitingPrice(order: TradeOrderView): string | null {
  if (order.type === 'limit') return order.price;
  return order.type === 'take-profit' || order.type === 'stop' ? order.triggerPrice : null;
}

/**
 * The order can go to another price from here (Agents 8-4d): the user's own, on the venue by itself,
 * and for an entry with nothing filled yet. The API checks it again.
 */
export function isMovable(order: TradeOrderView, orders: readonly TradeOrderView[]): boolean {
  if (order.origin !== 'user' || order.cancelRequested || waitingPrice(order) === null) return false;
  const resting = order.status === 'open' || (order.reduceOnly && order.status === 'partially_filled');
  return resting && waitedEntry(order, orders) === undefined;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)} s`;
}

/** How fast it went: from seeing the condition to the send, and from the send to the venue's answer. */
export function latencyText(order: TradeOrderView): string {
  const parts: string[] = [];
  if (order.triggerMs !== null) parts.push(`triggered → sent ${seconds(order.triggerMs)}`);
  if (order.sendMs !== null) parts.push(`answered in ${seconds(order.sendMs)}`);
  return parts.join(' · ');
}

/** Over with a part of it done: a stop larger than the position closes what there is, and the venue ends the rest. */
const endedInPart = (order: TradeOrderView): boolean =>
  !isLive(order) && order.status !== 'filled' && Number(order.filled) > 0;

/** Why an order that is over ended so, or nothing to say. */
export function endReason(order: TradeOrderView): string {
  if (endedInPart(order)) return `${formatAmount(order.filled)} of ${formatAmount(order.size)} filled`;
  if (isLive(order) || order.reason === null) return '';
  return order.reason === 'never-arrived' ? 'no answer to the send, and the venue does not list it' : order.reason;
}

export type OrderTone = 'neutral' | 'good' | 'warn' | 'bad';

function openLabel(order: TradeOrderView): string {
  if (isManaged(order)) return 'Watching';
  return order.type === 'market' || order.type === 'limit' ? 'Open' : 'Waiting';
}

function pendingLabel(order: TradeOrderView): string {
  if (order.replaces !== null) return 'Moving';
  return order.managedBy === null ? 'Sending' : 'After the fill';
}

/** The order's state as the page says it. */
export function orderState(order: TradeOrderView): { label: string; tone: OrderTone } {
  if (order.cancelRequested && isLive(order)) return { label: 'Cancelling', tone: 'warn' };
  if (endedInPart(order)) return { label: 'Partly filled', tone: 'good' };
  switch (order.status) {
    case 'pending':
      return { label: pendingLabel(order), tone: 'neutral' };
    case 'submitted':
      return { label: 'Sending', tone: 'neutral' };
    case 'open':
      return { label: openLabel(order), tone: 'neutral' };
    case 'partially_filled':
      return { label: 'Partly filled', tone: 'good' };
    case 'unknown':
      return { label: 'Checking', tone: 'warn' };
    case 'filled':
      return { label: 'Filled', tone: 'good' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'neutral' };
    case 'rejected':
      return { label: 'Rejected', tone: 'bad' };
  }
}
