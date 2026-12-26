import { compareDecimals, decimal, type DecimalString, type OrderToFind, type VenueOrderView } from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { isStrategyId } from './actions.ts';
import type { PacificaOrdersApi, Past, RawPastOrder } from './orders-api.ts';
import { findTrailing } from './trailing.ts';

/**
 * Finding one of our orders on Pacifica (Agents 8-4), among the last ones placed: by the venue's id
 * once we have it, else by our client id, back to when it was sent; the venue's own site looks for
 * an unanswered order the same way. A stop that triggered is followed to the market order that took its place,
 * which has another id and none of ours.
 */

/** An order lives at most this long before it is refused as expired: it was not placed before. */
const SENT_WITHIN_MS = 60_000;
/** The order a triggered stop leaves is written this close to it (0 to 2 ms, as seen on 2026-12-25). */
const TAKES_PLACE_WITHIN_MS = 2000;
/** A triggered stop whose order is not listed after this did not leave one. */
const GONE_AFTER_MS = 120_000;
/** Looking for several orders at once reads the past ones only once. */
const SAME_READING_MS = 3000;
const TRIGGERED = 'stop_triggered';

/** What the lookup needs of an order, from its line or from its last event. */
interface Found {
  readonly venueOrderId: string;
  readonly symbol: string;
  readonly side: 'bid' | 'ask';
  readonly amount: DecimalString;
  readonly status: string;
  readonly reason: string | null;
  /** When it last changed, in milliseconds. */
  readonly at: number;
}

const NOT_LISTED: Omit<Found, 'venueOrderId'> = {
  symbol: '',
  side: 'bid',
  amount: decimal('0'),
  status: 'open',
  reason: null,
  at: 0,
};

const foundIn = (row: RawPastOrder): Found => ({
  venueOrderId: String(row.order_id),
  symbol: row.symbol,
  side: row.side,
  amount: row.amount,
  status: row.order_status,
  reason: row.reason ?? null,
  at: row.updated_at,
});

/** A status never seen says nothing: the order stays as it is and is looked up again. */
function viewOf(found: Found, wanted: DecimalString): VenueOrderView {
  const { venueOrderId, reason } = found;
  switch (found.status) {
    case 'filled':
      // The venue cuts a closing order down to what is left of the position: the rest will not come.
      return compareDecimals(found.amount, wanted) < 0
        ? { venueOrderId, status: 'cancelled', reason: 'the position was smaller' }
        : { venueOrderId, status: 'filled', reason: null };
    case 'cancelled':
      return { venueOrderId, status: 'cancelled', reason: reason === 'cancel' ? null : reason };
    case 'rejected':
      return { venueOrderId, status: 'rejected', reason: reason ?? 'rejected' };
    default:
      return { venueOrderId, status: 'open', reason: null };
  }
}

const sameKind = (row: RawPastOrder, stop: Found): boolean =>
  row.symbol === stop.symbol && row.side === stop.side && row.reduce_only;

/**
 * The order that took the place of a stop. Stops of the same size that triggered together left an
 * order each: they are paired in turn, since the venue does not say which is whose.
 */
function successorOf(stop: Found, past: readonly RawPastOrder[]): RawPastOrder | undefined {
  const near = (at: number): boolean => at >= stop.at - 5 && at <= stop.at + TAKES_PLACE_WITHIN_MS;
  const left = past
    .filter((r) => sameKind(r, stop) && !r.client_order_id && !r.stop_price && near(r.created_at))
    .sort((a, b) => a.order_id - b.order_id);
  const exact = left.filter((r) => compareDecimals(r.amount, stop.amount) === 0);
  // The position was smaller than the stop: its order is too.
  if (exact.length === 0) return left[0];
  const twins = past
    .filter((r) => sameKind(r, stop) && r.reason === TRIGGERED && near(r.updated_at))
    .filter((r) => compareDecimals(r.amount, stop.amount) === 0)
    .map((r) => r.order_id)
    .sort((a, b) => a - b);
  return exact[Math.max(0, twins.indexOf(Number(stop.venueOrderId)))] ?? exact.at(-1);
}

interface Reading extends Past<RawPastOrder> {
  readonly at: number;
}

export class OrderLookup {
  readonly #api: PacificaOrdersApi;
  readonly #clock: Clock;
  readonly #readings = new Map<string, Reading>();

  constructor(api: PacificaOrdersApi, clock: Clock) {
    this.#api = api;
    this.#clock = clock;
  }

  async find(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    // Once it fired, the order that took its place is looked up as any other.
    if (order.intent.type.kind === 'trailing' && (order.venueOrderId === null || isStrategyId(order.venueOrderId))) {
      return findTrailing(this.#api, account, order, this.#sentBy(order) - SENT_WITHIN_MS);
    }
    const found =
      order.venueOrderId === null
        ? await this.#byClientId(account, order)
        : await this.#byVenueId(account, order.venueOrderId);
    if (found === null) return null;
    if (found.status !== 'cancelled' || found.reason !== TRIGGERED) return viewOf(found, order.intent.size);
    return this.#triggered(account, found, order.intent.size);
  }

  #sentBy(order: OrderToFind): number {
    return order.sendBy?.getTime() ?? this.#clock.now();
  }

  async #byClientId(account: string, order: OrderToFind): Promise<Found | null> {
    const past = await this.#past(account, this.#sentBy(order) - SENT_WITHIN_MS);
    const row = past.find((r) => r.client_order_id === order.id);
    return row === undefined ? null : foundIn(row);
  }

  /**
   * Among the last orders, then on its own if it is older (as dear as a page of them). An order the
   * venue gave an id is there, listed yet or not: never "not found".
   */
  async #byVenueId(account: string, venueOrderId: string): Promise<Found> {
    const row = (await this.#past(account, this.#clock.now())).find((r) => String(r.order_id) === venueOrderId);
    if (row !== undefined) return foundIn(row);
    const [last] = await this.#api.events(venueOrderId);
    if (last === undefined) return { ...NOT_LISTED, venueOrderId };
    return {
      venueOrderId,
      symbol: last.symbol,
      side: last.side,
      amount: last.initial_amount,
      status: last.order_status,
      reason: last.event_type,
      at: last.created_at,
    };
  }

  async #triggered(account: string, stop: Found, wanted: DecimalString): Promise<VenueOrderView> {
    const { venueOrderId } = stop;
    const row = successorOf(stop, await this.#past(account, stop.at - SAME_READING_MS));
    if (row !== undefined) return { ...viewOf(foundIn(row), wanted), venueOrderId, successorId: String(row.order_id) };
    return this.#clock.now() - stop.at > GONE_AFTER_MS
      ? { venueOrderId, status: 'cancelled', reason: TRIGGERED }
      : { venueOrderId, status: 'open', reason: null };
  }

  /** At least the orders placed since then; a reading just made that goes back as far is used again. */
  async #past(account: string, since: number): Promise<readonly RawPastOrder[]> {
    const at = this.#clock.now();
    const last = this.#readings.get(account);
    if (last !== undefined && at - last.at < SAME_READING_MS && last.since <= since) return last.items;
    const past = await this.#api.past(account, since);
    this.#readings.set(account, { ...past, at });
    return past.items;
  }
}
