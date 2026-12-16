import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';

/**
 * Manual trading on Hyperliquid (Agents 3-6b), the parts the page computes: sizes from a USDC value,
 * estimates shown before the passkey, and how orders read. The API checks everything again, exactly.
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

const DIGITS = /^\d+$/u;

function decimalsOf(value: string): number {
  return value.split('.')[1]?.length ?? 0;
}

/** A decimal as an integer of `decimals` places, extra digits cut; null when it is not a plain positive number. */
function scaled(value: string, decimals: number): bigint | null {
  const [whole = '', fraction = '', ...rest] = value.trim().split('.');
  if (rest.length > 0 || !DIGITS.test(whole) || (fraction !== '' && !DIGITS.test(fraction))) return null;
  return BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, '0'));
}

function unscaled(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const digits = value.toString().padStart(decimals + 1, '0');
  let fraction = digits.slice(-decimals);
  while (fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  const whole = digits.slice(0, -decimals);
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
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
  takeProfit: string;
  stopLoss: string;
}

export interface TicketEstimate {
  /** The price the order may pay or take at worst: the limit, or the mark moved by the slippage. */
  price: number;
  /** What the order is worth at that price, in USDC, and the margin it takes at its leverage. */
  value: number;
  margin: number;
}

export function estimateTicket(draft: TicketDraft, mark: string, slippageBps: number): TicketEstimate | null {
  const size = Number(draft.size);
  const slip = (draft.side === 'buy' ? 1 : -1) * (slippageBps / 10_000);
  const price = draft.type === 'limit' ? Number(draft.price) : Number(mark) * (1 + slip);
  if (!positive(size) || !positive(price)) return null;
  const value = size * price;
  return { price, value, margin: value / Math.max(draft.leverage, 1) };
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** What stops the order before it is sent, or nothing: the API checks again, exactly. */
export function ticketProblem(
  draft: TicketDraft,
  market: VenueMarketView,
  estimate: TicketEstimate | null,
  maxValue: string,
): string | undefined {
  if (estimate === null) return draft.type === 'limit' ? 'Enter a size and a price' : 'Enter a size';
  if (estimate.value < Number(market.minNotional)) return `An order must be worth at least ${market.minNotional} USDC`;
  if (estimate.value > Number(maxValue)) return `An order may be worth at most ${maxValue} USDC for now`;
  return exitProblem(draft, estimate.price);
}

function exitProblem(draft: TicketDraft, price: number): string | undefined {
  const buy = draft.side === 'buy';
  const profit = draft.takeProfit === '' ? undefined : Number(draft.takeProfit);
  const stop = draft.stopLoss === '' ? undefined : Number(draft.stopLoss);
  if (profit !== undefined && (buy ? profit <= price : profit >= price)) {
    return `The take profit must be ${buy ? 'above' : 'below'} the entry price`;
  }
  if (stop !== undefined && (buy ? stop >= price : stop <= price)) {
    return `The stop loss must be ${buy ? 'below' : 'above'} the entry price`;
  }
  return undefined;
}

/** How far the mark is from the liquidation price, in percent of the mark; null without one. */
export function liquidationDistance(position: VenuePositionView, mark: string | null | undefined): number | null {
  if (position.liquidationPrice === null || mark === null || mark === undefined) return null;
  const now = Number(mark);
  const liquidation = Number(position.liquidationPrice);
  if (!positive(now)) return null;
  const gap = position.side === 'long' ? now - liquidation : liquidation - now;
  return Math.max(0, (gap / now) * 100);
}

const TYPE_LABEL: Readonly<Record<TradeOrderView['type'], string>> = {
  market: 'Market',
  limit: 'Limit',
  'take-profit': 'Take profit',
  stop: 'Stop loss',
};

export function orderTypeLabel(order: TradeOrderView): string {
  return TYPE_LABEL[order.type];
}

export type OrderTone = 'neutral' | 'good' | 'warn' | 'bad';

/** The order's state as the page says it. */
export function orderState(order: TradeOrderView): { label: string; tone: OrderTone } {
  if (order.cancelRequested && isLive(order)) return { label: 'Cancelling', tone: 'warn' };
  switch (order.status) {
    case 'pending':
    case 'submitted':
      return { label: 'Sending', tone: 'neutral' };
    case 'open':
      return { label: order.type === 'market' || order.type === 'limit' ? 'Open' : 'Waiting', tone: 'neutral' };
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
