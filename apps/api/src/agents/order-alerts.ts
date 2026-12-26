import {
  exitText,
  orderCause,
  type ExitFacts,
  type Instrument,
  type OrderIntent,
  type Ticket,
  type TradingExitsAlert,
  type TradingOrderAlert,
  type TradingVenue,
} from '@defigents/core';
import { intentOf, type OrderRow } from './trading-repository.ts';

/**
 * What the user does with orders, as the workspace's members are told of it (ADR 0055): an order
 * placed or moved, exits set, moved or taken off. What becomes of them is told by the engine.
 */

/** Where it happens, in names. */
export interface AlertPlace {
  readonly wallet: string;
  readonly venue: TradingVenue;
  readonly market: string;
}

function exitFacts({ type, size }: OrderIntent): ExitFacts {
  const trigger = type.kind === 'trigger' ? type.trigger : null;
  return { what: orderCause({ origin: 'user', type: type.kind, trigger, manager: null }), size, how: exitText(type) };
}

export function orderAlert(
  { wallet, venue, market }: AlertPlace,
  ticket: Ticket,
  leverage: number,
  moved: boolean,
): TradingOrderAlert {
  const { side, size, type } = ticket.entry;
  return {
    kind: 'agents.trading.order',
    data: {
      wallet,
      venue: venue.name,
      market,
      side,
      size,
      notional: ticket.notional,
      limitPrice: type.kind === 'limit' ? type.price : null,
      leverage,
      moved,
      exits: ticket.exits.map((exit) => exitFacts(exit.intent)),
    },
  };
}

export function exitsAlert(
  { wallet, venue, market }: AlertPlace,
  stage: TradingExitsAlert['data']['stage'],
  exits: readonly OrderIntent[],
): TradingExitsAlert {
  return {
    kind: 'agents.trading.exits',
    data: { stage, wallet, venue: venue.name, market, exits: exits.map(exitFacts) },
  };
}

/**
 * An exit taken off by hand. Null for an entry, whose end the engine tells, and for a stop the engine
 * itself keeps on the venue.
 */
export function removedExitAlert(place: AlertPlace, order: OrderRow): TradingExitsAlert | null {
  return order.reduceOnly && order.triggeredAt === null ? exitsAlert(place, 'removed', [intentOf(order)]) : null;
}

export const placeOf = (wallet: string, venue: TradingVenue, { symbol }: Instrument): AlertPlace => ({
  wallet,
  venue,
  market: symbol,
});
