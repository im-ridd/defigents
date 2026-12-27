import { DomainError } from '../errors.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { addDecimals, compareDecimals, multiplyDecimals } from '../decimal-math.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { OrderSide } from './instrument.ts';

/**
 * Orders of the order manager (ADR 0042): what was asked (the intent), how it is carried out
 * (native on the venue, or synthetic by the engine) and the order's life as a pure state machine.
 * The position comes from the fills, never from the order.
 */

export type TimeInForce = 'gtc' | 'ioc' | 'post-only';

export type TriggerKind = 'take-profit' | 'stop';

/** How far a trailing stop stays from the best price: a share of it (basis points) or a fixed amount. */
export type TrailDistance =
  { readonly unit: 'bps'; readonly value: number } | { readonly unit: 'price'; readonly value: DecimalString };

export type OrderType =
  | { readonly kind: 'limit'; readonly price: DecimalString; readonly timeInForce: TimeInForce }
  /** Sent as an IOC limit at the worst price accepted: a venue "market" order has no bound. */
  | { readonly kind: 'market'; readonly worstPrice: DecimalString }
  /** Becomes a market order with this worst price when the mark crosses the trigger. */
  | {
      readonly kind: 'trigger';
      readonly trigger: TriggerKind;
      readonly triggerPrice: DecimalString;
      readonly worstPrice: DecimalString;
    }
  /** A stop that follows the best mark since it started (or since the activation price) by a distance. */
  | { readonly kind: 'trailing'; readonly distance: TrailDistance; readonly activationPrice: DecimalString | null }
  /**
   * A stop moved to the entry price (past it by `offsetBps`, for the fees) once the position gains
   * `afterGainBps`.
   */
  | { readonly kind: 'breakeven'; readonly afterGainBps: number; readonly offsetBps: number }
  /** Closes the position at a set time. */
  | { readonly kind: 'time-exit'; readonly at: Date }
  | { readonly kind: 'twap'; readonly minutes: number };

export type OrderKind = OrderType['kind'];

/** What a strategy, a bot or the user asks for one market. */
export interface OrderIntent {
  readonly venue: ChainId;
  readonly market: AssetId;
  readonly side: OrderSide;
  /** Base units of the market (coins), positive, already rounded to the lot. */
  readonly size: DecimalString;
  readonly type: OrderType;
  /** Only shrinks a position: always allowed, even in pause and without a mandate. */
  readonly reduceOnly: boolean;
  /** The bot the order belongs to; null for the user's own orders. */
  readonly bot: string | null;
}

/**
 * A trailing stop the venue keeps and moves by itself, for the coins it was given, from an activation
 * price on where it has one (ADR 0058).
 */
export interface NativeTrailing {
  /** It takes the distance as a share of the best price too; elsewhere only as an amount. */
  readonly share: boolean;
}

/** What a venue can do by itself (`VenueAdapter.features`). */
export interface VenueFeatures {
  readonly postOnly: boolean;
  readonly reduceOnly: boolean;
  /** Take profit and stop held by the venue. */
  readonly triggers: boolean;
  /** Null where the engine moves a stop itself. */
  readonly trailing: NativeTrailing | null;
  readonly twap: boolean;
  /** Orders carry an id chosen by us and can be read and cancelled by it. */
  readonly clientIds: boolean;
  /** Cancels the open orders at a set time unless pushed back (dead man's switch). */
  readonly scheduledCancel: boolean;
  readonly subAccounts: boolean;
  /** Keys that can trade but not withdraw. */
  readonly tradingKeys: boolean;
  readonly testnet: boolean;
  /**
   * An order keeps its ids for life. Where it does not (Pacifica), a stop that triggers ends, and
   * goes on as another order with a new venue id and without ours.
   */
  readonly stableIds: boolean;
  /** Take profits and stops sent with an entry end with its position; elsewhere the engine cancels them. */
  readonly endsExits: boolean;
  /**
   * Finding an order whose send had no answer was seen working with a real one. Until then "not
   * found" is not proof enough: the wallet is paused and its members are told.
   */
  readonly provenLookup: boolean;
  /**
   * A stop that triggers closes its position. Where it may not (Imperial), the engine watches, and
   * closes at market what a stop left open.
   */
  readonly sureStops: boolean;
  /** How many times an hour a stop may move to another price; null where nothing limits it. */
  readonly stopMovesPerHour: number | null;
  /**
   * An order is done in exactly the coins asked. Where it goes in dollars (Imperial), the price of
   * that moment decides, and the coins come out about as asked (`isAboutSize`).
   */
  readonly exactSizes: boolean;
}

/** `native`: the venue keeps it, even if our server stops; `synthetic`: the engine watches the price. */
export type Execution = 'native' | 'synthetic';

/** How the order manager carries out an order on a venue; null when it cannot at all. */
export function chooseExecution(type: OrderType, reduceOnly: boolean, features: VenueFeatures): Execution | null {
  if (reduceOnly && !features.reduceOnly) return null;
  switch (type.kind) {
    case 'market':
      return 'native';
    case 'limit':
      return type.timeInForce === 'post-only' && !features.postOnly ? null : 'native';
    case 'trigger':
      return features.triggers ? 'native' : 'synthetic';
    case 'trailing':
      return features.trailing !== null && (features.trailing.share || type.distance.unit === 'price')
        ? 'native'
        : 'synthetic';
    case 'breakeven':
    case 'time-exit':
      // No venue holds these: the engine watches and places a stop or a close when the time comes.
      return reduceOnly ? 'synthetic' : null;
    case 'twap':
      return features.twap ? 'native' : null;
  }
}

export const ORDER_STATUSES = [
  'pending',
  'submitted',
  'open',
  'partially_filled',
  'filled',
  'cancelled',
  'rejected',
  'expired',
  'unknown',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const FINAL: ReadonlySet<OrderStatus> = new Set(['filled', 'cancelled', 'rejected', 'expired']);

export function isFinalStatus(status: OrderStatus): boolean {
  return FINAL.has(status);
}

/** A trade on the venue: price and fee exact, fee in the quote currency (negative for a rebate). */
export interface TradeFill {
  /** The venue's id of the fill: the same fill read twice counts once. */
  readonly id: string;
  readonly market: AssetId;
  readonly side: OrderSide;
  readonly size: DecimalString;
  readonly price: DecimalString;
  readonly fee: DecimalString;
  readonly at: Date;
}

export interface Order {
  /** Our id (a UUID), written before signing: the venue's client id comes from it. */
  readonly id: string;
  readonly intent: OrderIntent;
  readonly execution: Execution;
  readonly status: OrderStatus;
  /** Sum of the fills applied, in base units of the market. */
  readonly filled: DecimalString;
  readonly fillIds: readonly string[];
  readonly venueOrderId: string | null;
  /** The id it was signed with, where the signer picks one (`VenueAdapter.sentAs`); null elsewhere. */
  readonly sentAs: string | null;
  /** Why it was rejected or expired. */
  readonly reason: string | null;
  /** The venue refuses the signed action after this (Hyperliquid `expiresAfter`). */
  readonly sendBy: Date | null;
  readonly updatedAt: Date;
}

export type OrderEvent =
  | { readonly type: 'submitted'; readonly at: Date; readonly sendBy: Date | null }
  | { readonly type: 'accepted'; readonly at: Date; readonly venueOrderId: string }
  /** A stop that triggered goes on under another venue id (`VenueFeatures.stableIds`). */
  | { readonly type: 'renumbered'; readonly at: Date; readonly venueOrderId: string }
  /** `aboutSize`: the venue does orders in about the coins asked (`VenueFeatures.exactSizes`). */
  | { readonly type: 'fill'; readonly at: Date; readonly fill: TradeFill; readonly aboutSize?: boolean }
  | { readonly type: 'cancelled'; readonly at: Date }
  | { readonly type: 'expired'; readonly at: Date; readonly reason: string }
  | { readonly type: 'rejected'; readonly at: Date; readonly reason: string }
  /** The send had no answer: the order may or may not be on the venue. */
  | { readonly type: 'timed-out'; readonly at: Date };

/** An event that contradicts the order (a fill on a rejected order, more filled than asked). */
export class OrderStateError extends DomainError {
  readonly code = 'ORDER_STATE';
}

const ZERO = decimal('0');

export function newOrder(id: string, intent: OrderIntent, execution: Execution, now: Date): Order {
  return {
    id,
    intent,
    execution,
    status: 'pending',
    filled: ZERO,
    fillIds: [],
    venueOrderId: null,
    sentAs: null,
    reason: null,
    sendBy: null,
    updatedAt: now,
  };
}

const NOT_SENT: ReadonlySet<OrderStatus> = new Set(['pending', 'submitted', 'unknown']);

function isComplete(order: Order, filled: DecimalString): boolean {
  return compareDecimals(filled, order.intent.size) === 0;
}

const LEAST_SHARE = decimal('0.9');
const MOST_SHARE = decimal('1.1');

/** Whether these coins are the ones asked, on a venue that turns dollars into coins: within a tenth. */
export function isAboutSize(coins: DecimalString, asked: DecimalString): boolean {
  return (
    compareDecimals(coins, multiplyDecimals(asked, LEAST_SHARE)) >= 0 &&
    compareDecimals(coins, multiplyDecimals(asked, MOST_SHARE)) <= 0
  );
}

function onAccepted(order: Order, event: Extract<OrderEvent, { type: 'accepted' }>): Order {
  if (isFinalStatus(order.status)) return order;
  const venueOrderId = order.venueOrderId ?? event.venueOrderId;
  if (order.status === 'open' || order.status === 'partially_filled') return { ...order, venueOrderId };
  return { ...order, status: 'open', venueOrderId, updatedAt: event.at };
}

function onFill(order: Order, event: Extract<OrderEvent, { type: 'fill' }>): Order {
  const { fill } = event;
  if (order.fillIds.includes(fill.id)) return order;
  if (order.status === 'rejected') throw new OrderStateError(`fill ${fill.id} on rejected order ${order.id}`);
  if (fill.market !== order.intent.market || fill.side !== order.intent.side) {
    throw new OrderStateError(`fill ${fill.id} is not of order ${order.id}`);
  }
  const filled = addDecimals(order.filled, fill.size);
  const fillIds = [...order.fillIds, fill.id];
  const { size } = order.intent;
  // There an exit set for all of a position also closes what was added to it later (Imperial).
  const closesMore = order.intent.reduceOnly && compareDecimals(filled, size) > 0;
  if (event.aboutSize === true && (isAboutSize(filled, size) || closesMore)) {
    // Never more than asked, as for any order: the fills tell the coins.
    const counted = compareDecimals(filled, size) > 0 ? size : filled;
    return { ...order, status: 'filled', reason: null, filled: counted, fillIds, updatedAt: event.at };
  }
  if (compareDecimals(filled, order.intent.size) > 0) {
    throw new OrderStateError(`order ${order.id} filled past its size (${filled} of ${order.intent.size})`);
  }
  const status = statusAfterFill(order, filled);
  return { ...order, status, filled, fillIds, updatedAt: event.at };
}

function statusAfterFill(order: Order, filled: DecimalString): OrderStatus {
  if (isComplete(order, filled)) return 'filled';
  // A fill read late, after the venue said cancelled or expired, adds up but keeps the status.
  if (order.status === 'cancelled' || order.status === 'expired') return order.status;
  return 'partially_filled';
}

function onClosed(order: Order, status: 'cancelled' | 'expired', at: Date, reason: string | null): Order {
  if (isFinalStatus(order.status)) return order;
  return { ...order, status: isComplete(order, order.filled) ? 'filled' : status, reason, updatedAt: at };
}

function onRejected(order: Order, event: Extract<OrderEvent, { type: 'rejected' }>): Order {
  if (order.status === 'rejected') return order;
  if (!NOT_SENT.has(order.status) || compareDecimals(order.filled, ZERO) > 0) {
    throw new OrderStateError(`order ${order.id} rejected while ${order.status}`);
  }
  return { ...order, status: 'rejected', reason: event.reason, updatedAt: event.at };
}

/**
 * The order after an event. Events read late or twice (an acceptance after the first fill, the same
 * fill twice) change nothing; contradictions are an `OrderStateError`, for reconciliation to look at.
 */
export function applyOrderEvent(order: Order, event: OrderEvent): Order {
  switch (event.type) {
    case 'submitted':
      if (order.status !== 'pending') return order;
      return { ...order, status: 'submitted', sendBy: event.sendBy, updatedAt: event.at };
    case 'accepted':
      return onAccepted(order, event);
    case 'renumbered':
      return isFinalStatus(order.status) || order.venueOrderId === event.venueOrderId
        ? order
        : { ...order, venueOrderId: event.venueOrderId, updatedAt: event.at };
    case 'fill':
      return onFill(order, event);
    case 'cancelled':
      return onClosed(order, 'cancelled', event.at, null);
    case 'expired':
      return onClosed(order, 'expired', event.at, event.reason);
    case 'rejected':
      return onRejected(order, event);
    case 'timed-out':
      return order.status === 'submitted' ? { ...order, status: 'unknown', updatedAt: event.at } : order;
  }
}

/** An order as the venue reports it, read by our client id. */
export interface VenueOrderView {
  readonly venueOrderId: string;
  readonly status: 'open' | 'filled' | 'cancelled' | 'rejected' | 'expired';
  readonly reason: string | null;
  /** The venue id a stop goes on under once triggered, where that changes: its fills carry this one. */
  readonly successorId?: string | undefined;
}

/** The reason of an order the venue does not know once it could not accept it any more. */
export const NEVER_ARRIVED = 'never-arrived';

/**
 * What a lookup by client id says about an order in `unknown`. Not found and past `sendBy` (by
 * `graceMs`) means it never arrived: the order expires, and a new attempt is a new order with a new
 * id (never a blind resend). Not found before then says nothing yet: ask again later.
 */
export function eventsOfLookup(
  order: Order,
  view: VenueOrderView | null,
  now: Date,
  graceMs = 0,
): readonly OrderEvent[] {
  if (view === null) {
    const early = order.sendBy === null || now.getTime() <= order.sendBy.getTime() + graceMs;
    return early ? [] : [{ type: 'expired', at: now, reason: NEVER_ARRIVED }];
  }
  const known: OrderEvent[] = [{ type: 'accepted', at: now, venueOrderId: view.venueOrderId }];
  if (view.successorId !== undefined) known.push({ type: 'renumbered', at: now, venueOrderId: view.successorId });
  switch (view.status) {
    case 'open':
    case 'filled':
      // Filled comes from the fills, read on their own.
      return known;
    case 'cancelled':
      return [...known, { type: 'cancelled', at: now }];
    case 'expired':
      return [...known, { type: 'expired', at: now, reason: view.reason ?? 'expired' }];
    case 'rejected':
      return [{ type: 'rejected', at: now, reason: view.reason ?? 'rejected' }];
  }
}
