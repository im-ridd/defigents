import { decimal, type DecimalString } from '../decimal.ts';
import {
  compareDecimals,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
  sumDecimals,
} from '../decimal-math.ts';
import { marketTrips, oldestFirst, type HistoryFill, type HistoryFunding } from './closed-positions.ts';
import type { OrderKind, TriggerKind } from './order.ts';
import type { FillKind } from './venue.ts';

/**
 * What the trades of one order did to a position, for the message that tells it (ADR 0055): opened,
 * grown, reduced, closed or turned the other way, at what average price and with what result. Worked
 * out from the fills, like the history of closed positions: the venue's positions are read a moment
 * before or after them and may not hold them yet.
 */

export type PositionChange = 'opened' | 'increased' | 'reduced' | 'closed' | 'reversed';

export interface PositionNews {
  readonly change: PositionChange;
  /** The position that was opened or closed; for `reversed`, the new one. */
  readonly side: 'long' | 'short';
  /** What the order traded so far, in base units, and its average price. */
  readonly size: DecimalString;
  readonly price: DecimalString;
  /** What is held after it. */
  readonly left: DecimalString;
  /**
   * In the quote currency, fees paid: of the part closed for `reduced`, of the whole position (partial
   * closes and funding included) for `closed` and `reversed`; null when nothing was closed.
   */
  readonly net: DecimalString | null;
}

/** What is known of the order whose trades are told. */
export interface ToldOrder {
  /** The ids of its fills. */
  readonly fillIds: ReadonlySet<string>;
  readonly reduceOnly: boolean;
  /** The signed size the venue says is held on the market now. */
  readonly held: DecimalString;
}

const ZERO = decimal('0');
/** An average is shown, not booked. */
const PRICE_PLACES = 8;

const signOf = (value: DecimalString): number => compareDecimals(value, ZERO);
const sizeOf = (value: DecimalString): DecimalString => (signOf(value) < 0 ? negateDecimal(value) : value);
const signed = (fill: HistoryFill): DecimalString => (fill.side === 'buy' ? fill.size : negateDecimal(fill.size));
const sideOf = (value: DecimalString): 'long' | 'short' => (signOf(value) < 0 ? 'short' : 'long');

function changeBetween(before: DecimalString, after: DecimalString): PositionChange | null {
  const [was, is] = [signOf(before), signOf(after)];
  if (was === 0) return is === 0 ? null : 'opened';
  if (is === 0) return 'closed';
  if (is !== was) return 'reversed';
  const grown = compareDecimals(sizeOf(after), sizeOf(before));
  if (grown === 0) return null;
  return grown > 0 ? 'increased' : 'reduced';
}

const bookedBy = (fills: readonly HistoryFill[]): DecimalString =>
  subtractDecimals(sumDecimals(fills.map((f) => f.closedPnl)), sumDecimals(fills.map((f) => f.fee)));

function netOf(
  change: PositionChange,
  own: readonly HistoryFill[],
  through: readonly HistoryFill[],
  funding: readonly HistoryFunding[],
): DecimalString | null {
  if (change === 'opened' || change === 'increased') return null;
  if (change === 'reduced') return bookedBy(own);
  return marketTrips(through, funding).closed.at(-1)?.net ?? bookedBy(own);
}

/**
 * `fills`: every trade of the wallet on one market, `funding` what it paid or received there. Null when
 * none of the order's trades is among them, or when they left the position as it was.
 */
export function positionNews(
  fills: readonly HistoryFill[],
  funding: readonly HistoryFunding[],
  order: ToldOrder,
): PositionNews | null {
  const ordered = [...fills].sort(oldestFirst);
  const isTold = (f: HistoryFill): boolean => order.fillIds.has(f.id);
  const own = ordered.filter(isTold);
  const last = own.at(-1);
  if (last === undefined) return null;
  const size = sumDecimals(own.map((f) => f.size));
  const value = sumDecimals(own.map((f) => multiplyDecimals(f.size, f.price)));
  const traded = { size, price: divideDecimals(value, size, PRICE_PLACES) ?? last.price };

  const through = ordered.slice(0, ordered.lastIndexOf(last) + 1);
  const before = sumDecimals(ordered.slice(0, ordered.findIndex(isTold)).map(signed));
  const after = sumDecimals(through.map(signed));
  const change = changeBetween(before, after);
  if (order.reduceOnly && change !== 'reduced' && change !== 'closed') {
    // The position was there before the first trade the app knows of: the venue says what is left.
    return {
      ...traded,
      change: signOf(order.held) === 0 ? 'closed' : 'reduced',
      side: last.side === 'sell' ? 'long' : 'short',
      left: sizeOf(order.held),
      net: bookedBy(own),
    };
  }
  if (change === null) return null;
  return {
    ...traded,
    change,
    side: sideOf(signOf(after) === 0 ? before : after),
    left: sizeOf(after),
    net: netOf(change, own, through, funding),
  };
}

/** Why a trade happened, as the user knows it. */
export type TradeCause =
  | 'market'
  | 'limit'
  | 'take-profit'
  | 'stop'
  | 'trailing'
  | 'breakeven'
  | 'time-exit'
  | 'flatten'
  | 'guard'
  | 'liquidation'
  | 'adl';

/** What the order of a fill tells of it. */
export interface FillSource {
  readonly origin: 'user' | 'flatten' | 'guard' | 'bot';
  readonly type: OrderKind;
  /** A trigger order's kind. */
  readonly trigger: TriggerKind | null;
  /** The type of the managed exit it worked for (a trailing stop's stop), or of the entry it waited for. */
  readonly manager: OrderKind | null;
}

const MANAGED_EXITS: ReadonlySet<OrderKind> = new Set(['trailing', 'breakeven', 'time-exit']);

/** The word for an order: the exit it worked for, its trigger, or how it was sent. */
export function orderCause({ origin, type, trigger, manager }: FillSource): TradeCause {
  if (origin === 'flatten' || origin === 'guard') return origin;
  const kind = manager !== null && MANAGED_EXITS.has(manager) ? manager : type;
  switch (kind) {
    case 'trailing':
    case 'breakeven':
    case 'time-exit':
    case 'limit':
      return kind;
    case 'trigger':
      return trigger ?? 'stop';
    case 'market':
    case 'twap':
      return 'market';
  }
}

/** Null for a trade of no order of ours that the venue did not make itself: it is told as foreign. */
export function fillCause(kind: FillKind, order: FillSource | undefined): TradeCause | null {
  if (kind !== 'trade') return kind;
  return order === undefined ? null : orderCause(order);
}
