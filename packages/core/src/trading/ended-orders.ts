import type { Execution, OrderStatus } from './order.ts';

/**
 * Which orders that ended without filling whole are worth a message (ADR 0055). An entry always is;
 * an exit only when the position may be left without it: most exits end because their position closed,
 * and that is told by the trade that closed it.
 */

export type EndedStatus = Extract<OrderStatus, 'rejected' | 'cancelled' | 'expired'>;

export function endedStatus(status: OrderStatus): EndedStatus | null {
  return status === 'rejected' || status === 'cancelled' || status === 'expired' ? status : null;
}

export interface EndedOrder {
  readonly status: EndedStatus;
  readonly origin: 'user' | 'flatten' | 'guard' | 'bot';
  readonly reduceOnly: boolean;
  readonly execution: Execution;
  readonly reason: string | null;
  /** The app asked for it: the user, a flatten, or the engine for an exit no longer needed. */
  readonly cancelRequested: boolean;
  /** Another order takes its place, at another price (ADR 0053). */
  readonly replaced: boolean;
  /** The entry it came with, or the exit it worked for, is over without a trade. */
  readonly parentGone: boolean;
  /** The market has a position it would have closed. */
  readonly held: boolean;
  /** The market traded a moment ago: exits end with the one that filled. */
  readonly justTraded: boolean;
}

export function endingIsNews(order: EndedOrder): boolean {
  // A flatten tells how it went by itself.
  if (order.origin === 'flatten' || order.replaced) return false;
  // A live bot takes off the entries it no longer wants: its log has them.
  if (!order.reduceOnly) return !(order.origin === 'bot' && order.cancelRequested);
  if (order.parentGone || !order.held) return false;
  if (order.status !== 'cancelled') return true;
  // Cancelled with a reason is the engine's doing; without one and not asked for, it is the venue's.
  const byVenue = order.execution === 'native' && order.reason === null && !order.cancelRequested;
  return byVenue && !order.justTraded;
}
