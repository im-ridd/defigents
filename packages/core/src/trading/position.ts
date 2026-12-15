import { decimal, type DecimalString } from '../decimal.ts';
import {
  addDecimals,
  compareDecimals,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
} from '../decimal-math.ts';
import type { AssetId } from '../ids/caip.ts';
import type { TradeFill } from './order.ts';

/**
 * A position made from its fills (ADR 0042), at average cost (ADR 0028), with exact decimals. The
 * cost of what is still open is kept as a total, not as an average price: a partial close takes its
 * share rounded at `COST_PLACES` and the remainder stays in the cost, so realized plus open cost
 * always adds up to what was paid.
 */

const COST_PLACES = 18;
const ZERO = decimal('0');

export interface TradePosition {
  readonly market: AssetId;
  /** Signed size in base units: positive long, negative short. */
  readonly size: DecimalString;
  /** What the open size cost, in the quote currency, always positive (zero when flat). */
  readonly cost: DecimalString;
  /** Profit taken by closing, before fees and funding. */
  readonly realized: DecimalString;
  /** Fees paid (negative when rebates exceed them). */
  readonly fees: DecimalString;
  /** Funding received (negative when paid). */
  readonly funding: DecimalString;
}

export function flatPosition(market: AssetId): TradePosition {
  return { market, size: ZERO, cost: ZERO, realized: ZERO, fees: ZERO, funding: ZERO };
}

const sign = (value: DecimalString): number => compareDecimals(value, ZERO);
const abs = (value: DecimalString): DecimalString => (sign(value) < 0 ? negateDecimal(value) : value);

function minDecimal(a: DecimalString, b: DecimalString): DecimalString {
  return compareDecimals(a, b) <= 0 ? a : b;
}

/** The part of `cost` that `closed` of `open` carries; all of it when everything closes. */
function costShare(cost: DecimalString, closed: DecimalString, open: DecimalString): DecimalString {
  if (compareDecimals(closed, open) === 0) return cost;
  return divideDecimals(multiplyDecimals(cost, closed), open, COST_PLACES) ?? ZERO;
}

/** The position after one fill: grows, shrinks, closes or flips. */
export function applyFill(position: TradePosition, fill: TradeFill): TradePosition {
  const direction = fill.side === 'buy' ? 1 : -1;
  const fees = addDecimals(position.fees, fill.fee);
  const held = sign(position.size);
  if (held === 0 || held === direction) {
    const size = addDecimals(position.size, direction > 0 ? fill.size : negateDecimal(fill.size));
    const cost = addDecimals(position.cost, multiplyDecimals(fill.size, fill.price));
    return { ...position, size, cost, fees };
  }
  const open = abs(position.size);
  const closed = minDecimal(open, fill.size);
  const share = costShare(position.cost, closed, open);
  const proceeds = multiplyDecimals(closed, fill.price);
  // Long: sold for proceeds what cost `share`. Short: bought back for proceeds what brought `share`.
  const gain = held > 0 ? subtractDecimals(proceeds, share) : subtractDecimals(share, proceeds);
  const realized = addDecimals(position.realized, gain);
  const rest = subtractDecimals(fill.size, closed);
  if (sign(rest) === 0) {
    const size = held > 0 ? subtractDecimals(position.size, closed) : addDecimals(position.size, closed);
    return { ...position, size, cost: subtractDecimals(position.cost, share), realized, fees };
  }
  // Flipped: the rest opens the other way at the fill's price.
  const size = direction > 0 ? rest : negateDecimal(rest);
  return { ...position, size, cost: multiplyDecimals(rest, fill.price), realized, fees };
}

export function applyFunding(position: TradePosition, payment: DecimalString): TradePosition {
  return { ...position, funding: addDecimals(position.funding, payment) };
}

export function positionOf(market: AssetId, fills: readonly TradeFill[]): TradePosition {
  const ordered = [...fills].sort((a, b) => a.at.getTime() - b.at.getTime());
  return ordered.reduce(applyFill, flatPosition(market));
}

/** Average entry price with `places` decimals; undefined when flat. */
export function entryPrice(position: TradePosition, places: number): DecimalString | undefined {
  if (sign(position.size) === 0) return undefined;
  return divideDecimals(position.cost, abs(position.size), places);
}

/** Profit of the open size at `mark`. */
export function unrealizedAt(position: TradePosition, mark: DecimalString): DecimalString {
  const value = multiplyDecimals(abs(position.size), mark);
  const held = sign(position.size);
  if (held === 0) return ZERO;
  return held > 0 ? subtractDecimals(value, position.cost) : subtractDecimals(position.cost, value);
}

/** Result at `mark`: realized + unrealized − fees + funding (deposits and withdrawals are not profit). */
export function resultAt(position: TradePosition, mark: DecimalString): DecimalString {
  const gross = addDecimals(position.realized, unrealizedAt(position, mark));
  return addDecimals(subtractDecimals(gross, position.fees), position.funding);
}

/** Value of the open size at `mark`, always positive. */
export function exposureAt(position: TradePosition, mark: DecimalString): DecimalString {
  return multiplyDecimals(abs(position.size), mark);
}
