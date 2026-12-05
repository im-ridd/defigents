import { addDecimals, compareDecimals, divideDecimals, multiplyDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { AssetId } from '../ids/caip.ts';
import type { PerpFill, PerpSide } from './model.ts';

/** What an order did to the trader's position in one market. */
export type PerpMoveKind = 'open' | 'increase' | 'reduce' | 'close' | 'flip';

/** One order of a trader, as it appears in the feed: all its fills merged. */
export interface PerpMove {
  readonly asset: AssetId;
  /** Time of the first fill. */
  readonly time: Date;
  readonly kind: PerpMoveKind;
  /** Side of the position the move opens, grows or keeps; for a close, the side that was closed. */
  readonly side: PerpSide;
  /** Coins traded, positive. */
  readonly size: DecimalString;
  /** Volume-weighted price of the fills. */
  readonly price: DecimalString;
  /** USD notional: Σ size × price. */
  readonly value: DecimalString;
  /** Signed positions before and after the order. */
  readonly positionBefore: DecimalString;
  readonly positionAfter: DecimalString;
  /** Realised PnL of the order minus its fees. */
  readonly realizedPnl: DecimalString;
  readonly fee: DecimalString;
  readonly orderId: string;
  readonly hash: string;
  readonly taker: boolean;
}

const ZERO = decimal('0');
/** Decimals of the average price: more than any venue quotes. */
const PRICE_PLACES = 12;

function sign(value: DecimalString): -1 | 0 | 1 {
  return compareDecimals(value, ZERO) as -1 | 0 | 1;
}

function negate(value: DecimalString): DecimalString {
  return multiplyDecimals(value, decimal('-1'));
}

function abs(value: DecimalString): DecimalString {
  return sign(value) < 0 ? negate(value) : value;
}

function signedSize(fill: PerpFill): DecimalString {
  return fill.side === 'buy' ? fill.size : negate(fill.size);
}

export function moveKind(before: DecimalString, after: DecimalString): PerpMoveKind {
  const from = sign(before);
  const to = sign(after);
  if (from === 0) return 'open';
  if (to === 0) return 'close';
  if (from !== to) return 'flip';
  return compareDecimals(abs(after), abs(before)) > 0 ? 'increase' : 'reduce';
}

function sideOf(before: DecimalString, after: DecimalString): PerpSide {
  const reference = sign(after) === 0 ? before : after;
  return sign(reference) < 0 ? 'short' : 'long';
}

function merge(fills: readonly PerpFill[]): PerpMove | undefined {
  const first = fills[0];
  const last = fills.at(-1);
  if (!first || !last) return undefined;
  const size = sumDecimals(fills.map((f) => f.size));
  const value = sumDecimals(fills.map((f) => multiplyDecimals(f.size, f.price)));
  const fee = sumDecimals(fills.map((f) => f.fee));
  const before = first.startPosition;
  // From the last fill, not by adding sizes: other orders may fill in between.
  const after = addDecimals(last.startPosition, signedSize(last));
  return {
    asset: first.asset,
    time: first.time,
    kind: moveKind(before, after),
    side: sideOf(before, after),
    size,
    price: divideDecimals(value, size, PRICE_PLACES) ?? first.price,
    value,
    positionBefore: before,
    positionAfter: after,
    realizedPnl: addDecimals(sumDecimals(fills.map((f) => f.closedPnl)), negate(fee)),
    fee,
    orderId: first.orderId,
    hash: first.hash,
    taker: fills.some((f) => f.taker),
  };
}

/**
 * Groups fills into one move per order and market, in time order. An order that both closes a
 * position and opens the opposite one is a `flip`.
 */
export function perpMoves(fills: readonly PerpFill[]): PerpMove[] {
  const groups = new Map<string, PerpFill[]>();
  const sorted = [...fills].sort((a, b) => a.time.getTime() - b.time.getTime());
  for (const fill of sorted) {
    const key = `${fill.asset}|${fill.orderId}`;
    const group = groups.get(key);
    if (group) group.push(fill);
    else groups.set(key, [fill]);
  }
  return [...groups.values()]
    .flatMap((group) => merge(group) ?? [])
    .sort((a, b) => a.time.getTime() - b.time.getTime());
}
