import type { VenuePositionView } from '@defigents/api-contract';
import { rawLiquidation, type TicketOutcome } from './ticket-outcome.ts';
import type { TicketDraft } from './trade.ts';

/**
 * What an order makes of the position already open on its market. A perp DEX holds one position per
 * market: an order the same way adds to it at the average price, one the other way takes from it, and
 * opens the rest beyond it. Its leverage is one too, the last order's, but where each order keeps its
 * own (`ownMargin`). Estimates, before fees and funding.
 */

export interface CombinedPosition {
  change: 'added' | 'reduced' | 'closed' | 'flipped';
  side: VenuePositionView['side'];
  /** Coins. */
  size: number;
  /** The average entry; null when the venue does not tell the one held. */
  entry: number | null;
  liquidation: number | null;
}

interface NewOrder {
  long: boolean;
  /** Where it is expected to fill. */
  from: number;
  size: number;
  leverage: number;
  /** Its margin is added to the position's, which keeps its own (`PerpVenue.leveragePerOrder`). */
  ownMargin?: boolean;
}

/** Coins without the noise of binary fractions: 0.1 + 0.2 is 0.3. */
const coins = (value: number): number => Number(value.toPrecision(12));

const positive = (value: number): number | null => (Number.isFinite(value) && value > 0 ? value : null);

/** Leverages are whole on every venue; what an account tells may not be. */
export function heldLeverage(position: Pick<VenuePositionView, 'leverage'> | undefined): number | null {
  const held = Math.round(Number(position?.leverage ?? 0));
  return held >= 1 ? held : null;
}

/** The leverage a new order starts with: that of the position it adds to, or the usual one. */
export function startLeverage(
  position: Pick<VenuePositionView, 'leverage'> | undefined,
  usual: number,
  maxLeverage: number,
): number {
  return Math.min(heldLeverage(position) ?? usual, maxLeverage);
}

/**
 * Where the position with the order in it is liquidated. With isolated margin that is the average of
 * the two, weighed by size, as long as the margin of the first part stays. At another leverage the
 * venue may count that margin again: then the nearer of the two answers is given, never the better one.
 */
function liquidationWith(
  position: VenuePositionView,
  order: NewOrder,
  { size, entry }: { size: number; entry: number },
  maxLeverage: number,
): number | null {
  const { long, leverage, ownMargin = false } = order;
  const held = heldLeverage(position) ?? leverage;
  const told = Number(position.liquidationPrice ?? 0);
  const before = told > 0 ? told : rawLiquidation(long, Number(position.entryPrice), held, maxLeverage);
  const added = rawLiquidation(long, order.from, leverage, maxLeverage);
  const kept = (before * Number(position.size) + added * order.size) / size;
  if (held === leverage || ownMargin) return positive(kept);
  const counted = rawLiquidation(long, entry, leverage, maxLeverage);
  return positive(long ? Math.max(kept, counted) : Math.min(kept, counted));
}

function addedTo(position: VenuePositionView, order: NewOrder, maxLeverage: number): CombinedPosition {
  const held = Number(position.size);
  const size = coins(held + order.size);
  const base = { change: 'added', side: position.side, size } as const;
  if (position.entryPrice === null) return { ...base, entry: null, liquidation: null };
  const entry = (Number(position.entryPrice) * held + order.from * order.size) / size;
  return { ...base, entry, liquidation: liquidationWith(position, order, { size, entry }, maxLeverage) };
}

export function combinedPosition(
  position: VenuePositionView,
  order: NewOrder,
  maxLeverage: number,
): CombinedPosition | null {
  if (positive(order.size) === null || positive(order.from) === null) return null;
  if (order.long === (position.side === 'long')) return addedTo(position, order, maxLeverage);
  const left = coins(Number(position.size) - order.size);
  if (left < 0) {
    return {
      change: 'flipped',
      side: order.long ? 'long' : 'short',
      size: -left,
      entry: order.from,
      liquidation: positive(rawLiquidation(order.long, order.from, order.leverage, maxLeverage)),
    };
  }
  return {
    change: left === 0 ? 'closed' : 'reduced',
    side: position.side,
    size: left,
    entry: position.entryPrice === null ? null : Number(position.entryPrice),
    liquidation: left === 0 ? null : positive(Number(position.liquidationPrice ?? 0)),
  };
}

/** The shares of a position its exits close, in percent. */
export interface ClosedShares {
  target: number;
  stop: number;
}

/** The shares the order's own exits close of it; a trailing stop that waits for a price protects nothing yet. */
export function sharesOfTicket(
  outcome: Pick<TicketOutcome, 'takeProfits' | 'stops'>,
  { trailing }: Pick<TicketDraft['exits'], 'trailing'>,
): ClosedShares {
  const total = (steps: TicketOutcome['stops']): number =>
    Math.min(
      100,
      steps.reduce((sum, step) => sum + step.percent, 0),
    );
  const follows = trailing.on && trailing.activation.trim() === '';
  return { target: total(outcome.takeProfits), stop: follows ? 100 : total(outcome.stops) };
}

/**
 * How much of the position the exits close once the order is in it. Exits keep the size they were set
 * for: those held do not grow with the position, and the order's cover only its own part. Where one
 * for all of the position does grow (`PerpVenue.exitsGrow`), it still closes everything.
 */
export function sharesTogether(
  held: { size: number; closed: ClosedShares; grows?: { target: boolean; stop: boolean } },
  added: { size: number; closed: ClosedShares },
): ClosedShares {
  const share = (kind: keyof ClosedShares): number =>
    held.grows?.[kind] === true
      ? 100
      : Math.round((held.closed[kind] * held.size + added.closed[kind] * added.size) / (held.size + added.size));
  return { target: share('target'), stop: share('stop') };
}
