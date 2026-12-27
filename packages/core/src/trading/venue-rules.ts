import { InvalidOrderError } from './exit-plan.ts';
import type { OrderSide } from './instrument.ts';
import type { CloseInput, Ticket } from './ticket.ts';
import type { TradingVenue } from './trading-venue.ts';

/**
 * What some venues do not take and others do (`TradingVenue`, ADR 0057): refused here, before anything
 * is written, with a reason for the user. Pure: the API checks, and the adapter refuses it again.
 */

/** An entry: a limit that only opens has nothing else to say. */
export function checkVenueTicket(
  { name, bookLimits }: Pick<TradingVenue, 'name' | 'bookLimits'>,
  { entry }: Pick<Ticket, 'entry'>,
): void {
  if (!bookLimits && entry.type.kind === 'limit' && entry.type.timeInForce !== 'gtc') {
    throw new InvalidOrderError(`${name} has no post-only orders`);
  }
}

export function checkVenueClose(
  { name, bookLimits }: Pick<TradingVenue, 'name' | 'bookLimits'>,
  { limitPrice }: CloseInput,
): void {
  if (!bookLimits && limitPrice !== undefined) {
    throw new InvalidOrderError(`${name} has no closing limit orders: use a take profit at that price`);
  }
}

/**
 * Whether an order that opens would make a second position on its market, against the one there is or
 * the one that waits: `others` are the sides those were, or are to be, opened on.
 */
export function opensAgainst(
  { nets }: Pick<TradingVenue, 'nets'>,
  side: OrderSide,
  others: readonly OrderSide[],
): boolean {
  return !nets && others.some((other) => other !== side);
}
