import type { ProtectPositionBody, TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { formatDateTime, formatPrice, formatUsd } from './format.ts';

/**
 * Manual trading on a venue (Agents 3-6b, 3-7a), the parts the page computes: sizes from a USDC
 * value, exits as the API takes them, estimates shown before the passkey, and how orders read. The
 * API checks everything again, exactly.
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

/** A take profit step as typed: its price and the share of the position it closes. */
export interface StepDraft {
  /** Only for the page to tell the steps apart. */
  id: string;
  price: string;
  percent: string;
}

/** The exits as typed, for a new order or for a position already open. */
export interface ExitDraft {
  /** One step closes everything; more need shares that add up to 100. */
  takeProfits: StepDraft[];
  stopLoss: string;
  trailing: { on: boolean; unit: 'percent' | 'usdc'; value: string; activation: string };
  breakeven: { on: boolean; percent: string };
  /** `datetime-local` text, in the browser's time zone. */
  closeAt: { on: boolean; at: string };
}

export const EMPTY_EXITS: ExitDraft = {
  takeProfits: [{ id: 'tp-0', price: '', percent: '100' }],
  stopLoss: '',
  trailing: { on: false, unit: 'percent', value: '', activation: '' },
  breakeven: { on: false, percent: '' },
  closeAt: { on: false, at: '' },
};

export type ExitsBody = Omit<ProtectPositionBody, 'market'>;

type Checked<T> = { value: T } | { problem: string };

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
  if (!positive(size) || !positive(price)) return null;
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

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** What the account has for the order's margin (3-10g): its free margin and its position on the market. */
export interface TicketFunds {
  /** In USDC. */
  free: string;
  position: Pick<VenuePositionView, 'side' | 'size' | 'leverage'> | undefined;
  /** The venue does not lower the leverage of an open position (`PerpVenue.leverageOnlyUp`). */
  leverageOnlyUp: boolean;
}

/** The leverage is under that of the position held, where it can only go up. */
function leverageProblem(leverage: number, { position, leverageOnlyUp }: TicketFunds): string | undefined {
  const held = Number(position?.leverage ?? 0);
  if (!leverageOnlyUp || leverage >= held) return undefined;
  return `With this position open the leverage can only go up: choose at least ${String(held)}x`;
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
  const against = position !== undefined && (position.side === 'long') !== (draft.side === 'buy');
  const closing = against ? Math.min(Number(position.size), size) : 0;
  return ((size - closing) * estimate.price) / Math.max(draft.leverage, 1);
}

/** What the account cannot do for the order: its margin, or its leverage with the position held. */
function fundsProblem(draft: TicketDraft, estimate: TicketEstimate, funds: TicketFunds): string | undefined {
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
  const reference = draft.type === 'limit' ? Number(draft.price) : Number(market.mark);
  const exits = exitsOf(draft.exits, draft.side === 'buy', reference, new Date());
  return 'problem' in exits ? exits.problem : undefined;
}

/** A percent typed with at most two decimals, in basis points (1.5 → 150); null when it is not one. */
export function bpsOf(percent: string): number | null {
  const units = scaled(percent, 2);
  if (units === null || (percent.trim().split('.')[1]?.length ?? 0) > 2) return null;
  return Number(units);
}

function filledSteps(steps: readonly StepDraft[]): StepDraft[] {
  return steps.filter((step) => step.price.trim() !== '');
}

function takeProfitsOf(
  steps: readonly StepDraft[],
  long: boolean,
  reference: number,
): Checked<ExitsBody['takeProfits']> {
  const filled = filledSteps(steps);
  if (filled.length === 0) return { value: undefined };
  if (filled.some((step) => (long ? Number(step.price) <= reference : Number(step.price) >= reference))) {
    return { problem: `The take profit must be ${long ? 'above' : 'below'} the price` };
  }
  if (filled.length === 1) return { value: [{ price: filled[0]?.price.trim() ?? '', percent: 100 }] };
  const shares = filled.map((step) => Number(step.percent));
  if (shares.some((share) => !Number.isInteger(share) || share < 1) || shares.reduce((a, b) => a + b, 0) !== 100) {
    return { problem: 'The take profit shares must add up to 100%' };
  }
  return { value: filled.map((step, i) => ({ price: step.price.trim(), percent: shares[i] ?? 0 })) };
}

function stopOf(stop: string, long: boolean, reference: number): Checked<string | undefined> {
  const typed = stop.trim();
  if (typed === '') return { value: undefined };
  const price = Number(typed);
  if (long ? price >= reference : price <= reference) {
    return { problem: `The stop loss must be ${long ? 'below' : 'above'} the price` };
  }
  return { value: typed };
}

function trailingOf(trailing: ExitDraft['trailing'], reference: number): Checked<ExitsBody['trailing']> {
  if (!trailing.on) return { value: undefined };
  const activation = trailing.activation.trim() === '' ? {} : { activationPrice: trailing.activation.trim() };
  if (trailing.unit === 'percent') {
    const bps = bpsOf(trailing.value);
    if (bps === null || bps < 10 || bps > 5000)
      return { problem: 'The trailing distance must be between 0.1% and 50%' };
    return { value: { unit: 'bps', value: bps, ...activation } };
  }
  const amount = Number(trailing.value);
  if (!positive(amount) || amount >= reference) {
    return { problem: 'The trailing distance must be above zero and below the price' };
  }
  return { value: { unit: 'price', value: trailing.value.trim(), ...activation } };
}

function breakevenOf(breakeven: ExitDraft['breakeven']): Checked<number | undefined> {
  if (!breakeven.on) return { value: undefined };
  const bps = bpsOf(breakeven.percent);
  if (bps === null || bps <= 10 || bps > 5000) return { problem: 'The break-even gain must be between 0.11% and 50%' };
  return { value: bps };
}

const MINUTE_MS = 60_000;
const MAX_CLOSE_AHEAD_MS = 30 * 86_400_000;

function closeAtOf(closeAt: ExitDraft['closeAt'], now: Date): Checked<string | undefined> {
  if (!closeAt.on) return { value: undefined };
  const at = new Date(closeAt.at);
  const ahead = at.getTime() - now.getTime();
  if (Number.isNaN(ahead) || ahead < MINUTE_MS || ahead > MAX_CLOSE_AHEAD_MS) {
    return { problem: 'The closing time must be between a minute and 30 days from now' };
  }
  return { value: at.toISOString() };
}

/**
 * The exits as the API takes them, or what is wrong with them. `reference` is the price the
 * position starts from: the limit, or the mark.
 */
export function exitsOf(draft: ExitDraft, long: boolean, reference: number, now: Date): Checked<ExitsBody> {
  const takeProfits = takeProfitsOf(draft.takeProfits, long, reference);
  if ('problem' in takeProfits) return takeProfits;
  const stopLoss = stopOf(draft.stopLoss, long, reference);
  if ('problem' in stopLoss) return stopLoss;
  const trailing = trailingOf(draft.trailing, reference);
  if ('problem' in trailing) return trailing;
  const breakeven = breakevenOf(draft.breakeven);
  if ('problem' in breakeven) return breakeven;
  const closeAt = closeAtOf(draft.closeAt, now);
  if ('problem' in closeAt) return closeAt;
  const body: ExitsBody = {};
  if (takeProfits.value) body.takeProfits = takeProfits.value;
  if (stopLoss.value !== undefined) body.stopLoss = stopLoss.value;
  if (trailing.value) body.trailing = trailing.value;
  if (breakeven.value !== undefined) body.breakevenAfterBps = breakeven.value;
  if (closeAt.value !== undefined) body.closeAt = closeAt.value;
  return { value: body };
}

/** At least one exit is asked. */
export function hasExits(body: ExitsBody): boolean {
  return Object.keys(body).length > 0;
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
  trailing: 'Trailing stop',
  breakeven: 'Break-even stop',
  'time-exit': 'Close',
};

export function orderTypeLabel(order: TradeOrderView): string {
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
 * Orders as the list shows them: the stops and closes the engine placed for a managed exit are not
 * rows of their own; the exit shows the latest one's timings.
 */
export function groupOrders(orders: readonly TradeOrderView[]): {
  rows: TradeOrderView[];
  latestCarrier: ReadonlyMap<string, TradeOrderView>;
} {
  const managed = new Set(orders.filter(isManaged).map((o) => o.id));
  const latestCarrier = new Map<string, TradeOrderView>();
  const rows: TradeOrderView[] = [];
  // Newest first: the first carrier met is the latest.
  for (const order of orders) {
    if (order.managedBy !== null && managed.has(order.managedBy)) {
      if (!latestCarrier.has(order.managedBy)) latestCarrier.set(order.managedBy, order);
    } else {
      rows.push(order);
    }
  }
  return { rows, latestCarrier };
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

/** Why an order that is over ended so, or nothing to say. */
export function endReason(order: TradeOrderView): string {
  if (isLive(order) || order.reason === null) return '';
  return order.reason === 'never-arrived' ? 'no answer to the send, and the venue does not list it' : order.reason;
}

export type OrderTone = 'neutral' | 'good' | 'warn' | 'bad';

function openLabel(order: TradeOrderView): string {
  if (isManaged(order)) return 'Watching';
  return order.type === 'market' || order.type === 'limit' ? 'Open' : 'Waiting';
}

/** The order's state as the page says it. */
export function orderState(order: TradeOrderView): { label: string; tone: OrderTone } {
  if (order.cancelRequested && isLive(order)) return { label: 'Cancelling', tone: 'warn' };
  switch (order.status) {
    case 'pending':
      return { label: order.managedBy === null ? 'Sending' : 'After the fill', tone: 'neutral' };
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
