import { isFinalStatus, type OrderStatus, type TicketExit } from '@defigents/core';
import { OrderMoveError } from '../errors.ts';
import { intentOf, isWaiting, type OrderFamily, type OrderRow } from './trading-repository.ts';

/**
 * Which waiting orders may change price (Agents 8-4d, ADR 0053): the user's own limits, take profits
 * and stops that are on the venue by themselves.
 */

/** On the venue, with something left to do. */
const RESTING: ReadonlySet<string> = new Set(['open', 'partially_filled']);

const isOver = (row: OrderRow): boolean => isFinalStatus(row.status as OrderStatus);

/** Throws, with the reason for the user, when the order cannot be moved. */
export function checkMovable({ order, entry }: OrderFamily): void {
  if (!isWaiting(order)) throw new OrderMoveError('This order is no longer waiting');
  if (order.origin !== 'user') throw new OrderMoveError('This order was not placed by you: it cannot be moved by hand');
  if (order.execution !== 'native' || entry?.execution === 'synthetic') {
    throw new OrderMoveError('This exit follows its own rule: remove it and add another');
  }
  if (entry !== undefined && !isOver(entry)) {
    throw new OrderMoveError('It goes with an order that has not filled yet: it can be moved once that fills');
  }
  if (!RESTING.has(order.status)) {
    throw new OrderMoveError('This order is not on the exchange yet: try again in a moment');
  }
}

/** The exits of an entry not filled yet, as they go with its new one. */
export function exitsOf({ order, exits }: OrderFamily): TicketExit[] {
  return exits.map((exit) => ({ intent: intentOf(exit), withEntry: exit.parentId === order.id }));
}
