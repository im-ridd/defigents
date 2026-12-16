import { decimal, type DecimalString } from '../decimal.ts';
import {
  addDecimals,
  compareDecimals,
  divideDecimals,
  multiplyDecimals,
  subtractDecimals,
  sumDecimals,
} from '../decimal-math.ts';
import type { AssetId } from '../ids/caip.ts';
import type { TradeFill } from './order.ts';
import type { FillKind } from './venue.ts';

/**
 * The positions a wallet opened and closed, rebuilt from its fills (Agents 3-10e): one round trip
 * from the first fill that opens a position to the fill that brings it back to nothing. A fill that
 * flips the position ends one trip and starts the next with what is left; its fee is shared in
 * proportion. The profit is the one the venue booked on each closing fill (the chain is the truth),
 * funding is what was paid or received while the trip was open.
 */

/** A fill as the history reads it: with the order it came from, its kind and the profit it booked. */
export interface HistoryFill extends TradeFill {
  /** Our order, when the fill was ours. */
  readonly orderId: string | undefined;
  readonly kind: FillKind;
  /** Profit or loss the venue booked on what this fill closed, before fees. */
  readonly closedPnl: DecimalString;
}

export interface HistoryFunding {
  readonly market: AssetId;
  readonly at: Date;
  /** Received when positive, paid when negative. */
  readonly amount: DecimalString;
}

export interface ClosedPosition {
  readonly market: AssetId;
  readonly side: 'long' | 'short';
  /** The largest size held during the trip, in base units. */
  readonly size: DecimalString;
  /** Average price of what opened it. */
  readonly entryPrice: DecimalString;
  /** Average price of what closed it. */
  readonly exitPrice: DecimalString;
  readonly openedAt: Date;
  readonly closedAt: Date;
  /** Profit booked by the venue, before fees and funding. */
  readonly pnl: DecimalString;
  /** Fees paid (negative when rebates exceed them). */
  readonly fees: DecimalString;
  /** Funding received while open (negative when paid). */
  readonly funding: DecimalString;
  /** pnl − fees + funding. */
  readonly net: DecimalString;
  /** The order of the first fill, when it was ours: it says the leverage chosen. */
  readonly openingOrderId: string | undefined;
  /** The order of the last fill, when it was ours: it says how the position ended. */
  readonly closingOrderId: string | undefined;
  /** The last fill's kind: a liquidation or an auto-deleveraging closes without an order of ours. */
  readonly closingKind: FillKind;
  readonly fills: number;
}

/** Prices of a trip are shown, not booked: 8 decimals are plenty. */
const PRICE_PLACES = 8;
const FEE_PLACES = 18;
const ZERO = decimal('0');

interface Trip {
  readonly market: AssetId;
  readonly long: boolean;
  readonly openedAt: Date;
  readonly openingOrderId: string | undefined;
  open: DecimalString;
  largest: DecimalString;
  openedSize: DecimalString;
  openedValue: DecimalString;
  closedSize: DecimalString;
  closedValue: DecimalString;
  pnl: DecimalString;
  fees: DecimalString;
  fills: number;
}

function startTrip(fill: HistoryFill, size: DecimalString, fee: DecimalString): Trip {
  return {
    market: fill.market,
    long: fill.side === 'buy',
    openedAt: fill.at,
    openingOrderId: fill.orderId,
    open: size,
    largest: size,
    openedSize: size,
    openedValue: multiplyDecimals(size, fill.price),
    closedSize: ZERO,
    closedValue: ZERO,
    pnl: ZERO,
    fees: fee,
    fills: 1,
  };
}

function grow(trip: Trip, fill: HistoryFill): void {
  trip.open = addDecimals(trip.open, fill.size);
  if (compareDecimals(trip.open, trip.largest) > 0) trip.largest = trip.open;
  trip.openedSize = addDecimals(trip.openedSize, fill.size);
  trip.openedValue = addDecimals(trip.openedValue, multiplyDecimals(fill.size, fill.price));
  trip.fees = addDecimals(trip.fees, fill.fee);
  trip.fills += 1;
}

function averageOf(value: DecimalString, size: DecimalString): DecimalString {
  return divideDecimals(value, size, PRICE_PLACES) ?? ZERO;
}

function finish(trip: Trip, last: HistoryFill, funding: readonly HistoryFunding[]): ClosedPosition {
  const paid = sumDecimals(
    funding.filter((f) => f.market === trip.market && f.at > trip.openedAt && f.at <= last.at).map((f) => f.amount),
  );
  return {
    market: trip.market,
    side: trip.long ? 'long' : 'short',
    size: trip.largest,
    entryPrice: averageOf(trip.openedValue, trip.openedSize),
    exitPrice: averageOf(trip.closedValue, trip.closedSize),
    openedAt: trip.openedAt,
    closedAt: last.at,
    pnl: trip.pnl,
    fees: trip.fees,
    funding: paid,
    net: addDecimals(subtractDecimals(trip.pnl, trip.fees), paid),
    openingOrderId: trip.openingOrderId,
    closingOrderId: last.orderId,
    closingKind: last.kind,
    fills: trip.fills,
  };
}

/**
 * One closing fill on a trip: what it closed, and what is left of the fill past the position (a
 * flip) with its share of the fee; null when the fill only closed.
 */
function shrink(trip: Trip, fill: HistoryFill): { size: DecimalString; fee: DecimalString } | null {
  const closed = compareDecimals(fill.size, trip.open) <= 0 ? fill.size : trip.open;
  const rest = subtractDecimals(fill.size, closed);
  const flips = compareDecimals(rest, ZERO) > 0;
  const fee = flips ? (divideDecimals(multiplyDecimals(fill.fee, closed), fill.size, FEE_PLACES) ?? ZERO) : fill.fee;
  trip.open = subtractDecimals(trip.open, closed);
  trip.closedSize = addDecimals(trip.closedSize, closed);
  trip.closedValue = addDecimals(trip.closedValue, multiplyDecimals(closed, fill.price));
  trip.pnl = addDecimals(trip.pnl, fill.closedPnl);
  trip.fees = addDecimals(trip.fees, fee);
  trip.fills += 1;
  return flips ? { size: rest, fee: subtractDecimals(fill.fee, fee) } : null;
}

/** The trips of one market's fills, oldest first; a trip still open at the end is left out. */
function tripsOf(fills: readonly HistoryFill[], funding: readonly HistoryFunding[]): ClosedPosition[] {
  const closed: ClosedPosition[] = [];
  let trip: Trip | null = null;
  for (const fill of fills) {
    if (trip === null) {
      trip = startTrip(fill, fill.size, fill.fee);
    } else if (trip.long === (fill.side === 'buy')) {
      grow(trip, fill);
    } else {
      const left = shrink(trip, fill);
      if (compareDecimals(trip.open, ZERO) === 0) {
        closed.push(finish(trip, fill, funding));
        trip = left === null ? null : startTrip(fill, left.size, left.fee);
      }
    }
  }
  return closed;
}

/** Every closed position of these fills, the most recently closed first. */
export function closedPositions(fills: readonly HistoryFill[], funding: readonly HistoryFunding[]): ClosedPosition[] {
  const byMarket = new Map<AssetId, HistoryFill[]>();
  for (const fill of fills) {
    const list = byMarket.get(fill.market) ?? [];
    list.push(fill);
    byMarket.set(fill.market, list);
  }
  const closed = [...byMarket.values()].flatMap((list) =>
    tripsOf(
      [...list].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id)),
      funding,
    ),
  );
  return closed.sort((a, b) => b.closedAt.getTime() - a.closedAt.getTime());
}
