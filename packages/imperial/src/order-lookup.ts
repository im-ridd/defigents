import {
  compareDecimals,
  decimal,
  divideDecimals,
  isAboutSize,
  type DecimalString,
  type OrderToFind,
  type TrailDistance,
  type VenueFillRecord,
  type VenueOrderView,
} from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { TRAILING_ORDER, type ImperialApi, type RawPastOrder } from './api.ts';
import { marketOfAddress } from './markets.ts';
import { fillsAtMarket, sideOf } from './trades.ts';
import { fromUnits, PRICE_PLACES, USD_PLACES } from './units.ts';

/**
 * Finding one of our orders on Imperial (ADR 0057), which takes no ids of ours. Once it told us an
 * order's own, that one; before, what the order is and when it left, leaving out what is known to be
 * of our other orders (`taken`): two may look the same. An order at market never rests: only its
 * trade tells.
 */

/** How long an order may take to leave: the permission's window (`SEND_WINDOW_MS`). */
export const SEND_WINDOW_MS = 30_000;
/** Imperial writes whole seconds, by the chain's clock. */
const CLOCK_SLACK_MS = 3000;
/** An order at market is done or dropped within a minute. */
const DONE_WITHIN_MS = 120_000;
/** An order Imperial answered for, and lists nowhere after this, never landed. */
const LANDED_WITHIN_MS = 5 * 60_000;
/** The trades of a stop that fired are listed within this. */
const TRADED_WITHIN_MS = 60_000;

const ZERO = decimal('0');
/** Half a unit in the seventh digit: values in dollars turned back into coins are not exact. */
const PLACES = 12;

/** When the order may have left at the earliest, in milliseconds. */
function leftAt(order: OrderToFind, now: number): number {
  return (order.sendBy?.getTime() ?? now) - SEND_WINDOW_MS - CLOCK_SLACK_MS;
}

const triggerOf = (order: OrderToFind): DecimalString | undefined => {
  const { type } = order.intent;
  if (type.kind === 'limit') return type.price;
  return type.kind === 'trigger' ? type.triggerPrice : undefined;
};

/** A trailing stop is told by its distance: what it triggers at moves. */
function isTrailingLike(row: RawPastOrder, distance: TrailDistance): boolean {
  const own = row.ratchet?.trailDistance;
  return (
    row.orderType === TRAILING_ORDER &&
    own !== undefined &&
    distance.unit === 'price' &&
    compareDecimals(fromUnits(own, PRICE_PLACES), distance.value) === 0
  );
}

function isTriggerLike(row: RawPastOrder, order: OrderToFind): boolean {
  const price = triggerOf(order);
  return (
    row.orderType === (order.intent.type.kind === 'limit' ? 'limit' : 'stop_limit') &&
    price !== undefined &&
    compareDecimals(fromUnits(row.triggerPrice ?? '0', PRICE_PLACES), price) === 0
  );
}

function isLike(row: RawPastOrder, order: OrderToFind): boolean {
  const { market, side, reduceOnly, type } = order.intent;
  return (
    marketOfAddress(row.marketMint) === market &&
    (row.action === 'decrease') === reduceOnly &&
    sideOf(row.side, row.action === 'increase') === side &&
    (type.kind === 'trailing' ? isTrailingLike(row, type.distance) : isTriggerLike(row, order))
  );
}

/** Whether it filled other coins than the ones asked, by more than dollars turned into coins explain. */
function filledShort(row: RawPastOrder, wanted: DecimalString): boolean {
  const value = fromUnits(row.filledSizeUsd ?? '0', USD_PLACES);
  const price = fromUnits(row.avgFillPrice ?? '0', PRICE_PLACES);
  const coins = divideDecimals(value, price, PLACES) ?? ZERO;
  return compareDecimals(coins, wanted) < 0 && !isAboutSize(coins, wanted);
}

const reasonOf = (row: RawPastOrder): string | null => {
  // Imperial's word for a cancel asked for, ours included.
  if (row.statusReasonCode === 'operator_cancelled') return null;
  return row.statusReason?.slice(0, 200) ?? row.statusReasonCode ?? null;
};

export class OrderLookup {
  readonly #api: ImperialApi;
  readonly #clock: Clock;

  constructor(api: ImperialApi, clock: Clock) {
    this.#api = api;
    this.#clock = clock;
  }

  find(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    return order.intent.type.kind === 'market' ? this.#atMarket(account, order) : this.#resting(account, order);
  }

  async #resting(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    const from = leftAt(order, this.#clock.now());
    const row =
      order.venueOrderId === null
        ? (await this.#api.pastOrders(account, Math.floor(from / 1000))).find(
            (r) => r.createdAt * 1000 >= from && !order.taken?.has(r.orderPda) && isLike(r, order),
          )
        : await this.#api.order(order.venueOrderId);
    return row ? this.#viewOf(row, order) : this.#notListed(order);
  }

  #viewOf(row: RawPastOrder, order: OrderToFind): VenueOrderView {
    const venueOrderId = row.orderPda;
    switch (row.status) {
      case 'executed':
      case 'filled':
        return this.#doneView(row, order);
      case 'cancelled':
        return { venueOrderId, status: 'cancelled', reason: reasonOf(row) };
      case 'failed':
        return { venueOrderId, status: 'cancelled', reason: reasonOf(row) ?? 'failed' };
      default:
        // Resting, or a status never seen, which says nothing: it is looked up again.
        return { venueOrderId, status: 'open', reason: null };
    }
  }

  /** One that is over: a stop may have fired without closing anything, or a smaller position. */
  #doneView(row: RawPastOrder, { intent }: OrderToFind): VenueOrderView {
    const venueOrderId = row.orderPda;
    if (!filledShort(row, intent.size)) return { venueOrderId, status: 'filled', reason: null };
    if (compareDecimals(fromUnits(row.filledSizeUsd ?? '0', USD_PLACES), ZERO) > 0) {
      return { venueOrderId, status: 'cancelled', reason: 'filled in part' };
    }
    const since = this.#clock.now() - (row.executedAt ?? row.createdAt) * 1000;
    if (since < TRADED_WITHIN_MS) return { venueOrderId, status: 'open', reason: null };
    return { venueOrderId, status: 'cancelled', reason: 'it triggered, but nothing was traded' };
  }

  async #atMarket(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    const from = leftAt(order, this.#clock.now());
    const trades = fillsAtMarket(await this.#api.trades(account, Math.floor(from / 1000)));
    const own =
      trades.find((f) => f.venueOrderId === order.venueOrderId) ?? trades.find((f) => this.#couldBe(f, order, from));
    if (own === undefined) return this.#notListed(order);
    const venueOrderId = order.venueOrderId ?? own.venueOrderId;
    const short = compareDecimals(own.size, order.intent.size) < 0 && !isAboutSize(own.size, order.intent.size);
    return {
      venueOrderId,
      status: short ? 'cancelled' : 'filled',
      reason: short ? 'filled in part' : null,
      ...(own.venueOrderId === venueOrderId ? {} : { successorId: own.venueOrderId }),
    };
  }

  /** A trade at market of the same market and side, no larger than about ours, done when the order was. */
  #couldBe(fill: VenueFillRecord, { intent, taken }: OrderToFind, from: number): boolean {
    const at = fill.at.getTime();
    return (
      !taken?.has(fill.venueOrderId) &&
      fill.market === intent.market &&
      fill.side === intent.side &&
      (compareDecimals(fill.size, intent.size) <= 0 || isAboutSize(fill.size, intent.size)) &&
      at >= from &&
      at <= from + DONE_WITHIN_MS
    );
  }

  /** One Imperial answered for is given time to be listed; one it did not is not there. */
  #notListed(order: OrderToFind): VenueOrderView | null {
    const { venueOrderId } = order;
    if (venueOrderId === null) return null;
    return this.#clock.now() - leftAt(order, this.#clock.now()) < LANDED_WITHIN_MS
      ? { venueOrderId, status: 'open', reason: null }
      : null;
  }
}
