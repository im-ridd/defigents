import type { DecimalString } from '../decimal.ts';
import { compareDecimals } from '../decimal-math.ts';
import { InvalidOrderError, type TicketExit } from './exit-plan.ts';
import type { CloseInput, Ticket } from './ticket.ts';
import type { TradingVenue } from './trading-venue.ts';

/**
 * Venues where a position is opened by one order and closed whole (`TradingVenue.wholePositions`,
 * ADR 0057): what the others allow and these do not is refused here, before anything is written, with
 * a reason for the user. Pure: the API checks, and the adapter refuses it again.
 */

type Venue = Pick<TradingVenue, 'name' | 'wholePositions'>;

/** Take profits and stops for all of the position; those the engine keeps always are. */
export function checkWholeExits(venue: Venue, exits: readonly TicketExit[], size: DecimalString): void {
  if (!venue.wholePositions) return;
  if (exits.some(({ intent }) => intent.type.kind === 'trigger' && compareDecimals(intent.size, size) !== 0)) {
    throw new InvalidOrderError(`On ${venue.name} a take profit or a stop closes the whole position: use 100%`);
  }
}

/** An entry with its exits. */
export function checkWholeTicket(venue: Venue, { entry, exits }: Pick<Ticket, 'entry' | 'exits'>): void {
  if (!venue.wholePositions) return;
  if (entry.type.kind === 'limit' && entry.type.timeInForce !== 'gtc') {
    throw new InvalidOrderError(`${venue.name} has no post-only orders`);
  }
  checkWholeExits(venue, exits, entry.size);
}

export function checkWholeClose(venue: Venue, { percent = 100, limitPrice }: CloseInput): void {
  if (!venue.wholePositions) return;
  if (percent !== 100) throw new InvalidOrderError(`On ${venue.name} a position is closed whole`);
  if (limitPrice !== undefined) {
    throw new InvalidOrderError(`${venue.name} has no closing limit orders: use a take profit at that price`);
  }
}
