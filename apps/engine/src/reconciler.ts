import {
  applyOrderEvent,
  compareDecimals,
  decimal,
  eventsOfLookup,
  OrderStateError,
  orphanedExits,
  reconcile,
  type ArmedExit,
  type FundingPayment,
  type Order,
  type OrderEvent,
  type VenueAccountState,
  type VenueFillRecord,
} from '@defigents/core';
import { scopeOf, tradingAccount, type TraderDeps } from './deps.ts';
import type { StoredOrder, TradeEvent, WalletRef } from './store.ts';

/**
 * Reconciliation of one wallet with the venue (ADR 0042): the venue is the truth. Its open orders
 * and fills move our orders on; orders it does not list are looked up by their id; its positions
 * replace ours; funding is read while something is held. Orders or trades that are not ours pause
 * the wallet and alert its members: someone else has its keys.
 */

const ZERO = decimal('0');
/** Fills are read again a little before the last one seen: the venue may list them late. */
const FILLS_OVERLAP_MS = 2 * 60_000;
/** With nothing seen yet, how far back the first reading goes. */
const FIRST_LOOK_BACK_MS = 24 * 3_600_000;
const FUNDING_EVERY_MS = 10 * 60_000;
/** Lookups by id cost weight: the rest wait for the next reconciliation. */
const MAX_LOOKUPS = 10;

/** Statuses of an order on the venue: resting, or waiting for its trigger. */
const ON_VENUE = new Set(['open', 'partially_filled']);

/**
 * Exits that were live before this reconciliation read the account: managed exits armed, and stops
 * or take profits standing on their own. Those sent with their entry are the venue's to cancel.
 */
function armedExits(live: readonly StoredOrder[]): ArmedExit[] {
  return live
    .filter((o) => {
      const { order } = o;
      if (!order.intent.reduceOnly || o.cancelRequested) return false;
      if (order.execution === 'synthetic') return order.status === 'open';
      return o.parentId === null && ON_VENUE.has(order.status);
    })
    .map((o) => ({ id: o.order.id, market: o.order.intent.market, side: o.order.intent.side }));
}

/** Nothing can have happened on an account without money, positions or orders. */
function isIdle(account: VenueAccountState, live: readonly StoredOrder[], storedPositions: number): boolean {
  return (
    account.positions.length === 0 &&
    compareDecimals(account.equity, ZERO) === 0 &&
    storedPositions === 0 &&
    live.every((o) => o.order.status === 'pending')
  );
}

function earliest(...dates: readonly (Date | null | undefined)[]): Date | undefined {
  const times = dates.flatMap((d) => (d ? [d.getTime()] : []));
  return times.length === 0 ? undefined : new Date(Math.min(...times));
}

/** The order after its events; an event that contradicts it is skipped and reported. */
function applyAll(order: Order, list: readonly OrderEvent[], conflicts: TradeEvent[]): Order {
  let current = order;
  for (const event of list) {
    try {
      current = applyOrderEvent(current, event);
    } catch (error) {
      if (!(error instanceof OrderStateError)) throw error;
      const once =
        event.type === 'fill' ? `${order.id}:${event.fill.id}` : `${order.id}:${event.type}:${current.status}`;
      conflicts.push({
        kind: 'order-conflict',
        orderId: order.id,
        details: { event: event.type, error: error.message },
        once,
      });
    }
  }
  return current;
}

function foreignEvents(orders: readonly { venueOrderId: string; market: string }[], fills: readonly VenueFillRecord[]) {
  return [
    ...orders.map((o): TradeEvent => ({
      kind: 'foreign-order',
      orderId: null,
      details: { venueOrderId: o.venueOrderId, market: o.market },
      once: o.venueOrderId,
    })),
    ...fills.map((f): TradeEvent => ({
      kind: 'foreign-fill',
      orderId: null,
      details: { fillId: f.id, venueOrderId: f.venueOrderId, market: f.market, side: f.side, size: f.size },
      once: f.id,
    })),
  ];
}

export class Reconciler {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  #fundingReadAt = Number.NEGATIVE_INFINITY;

  constructor(deps: TraderDeps, ref: WalletRef) {
    this.#deps = deps;
    this.#ref = ref;
  }

  /**
   * True when a send round should follow now: it asked for cancels (exits left without a position),
   * or an order others wait for changed (an entry filled: its take profit steps leave at once).
   */
  async run(): Promise<boolean> {
    const { store, venue } = this.#deps;
    const scope = scopeOf(this.#deps);
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    // Read before the account: an exit armed now was armed when the account was read.
    const live = await store.liveOrders(this.#ref, scope);
    const cursors = await store.cursors(this.#ref, scope);
    const account = await venue.account(trader.account);
    if (isIdle(account, live, cursors.positions)) return false;

    const now = this.#deps.now();
    const sent = earliest(...live.map((o) => o.submittedAt));
    const from = earliest(cursors.lastFillAt, sent) ?? new Date(now.getTime() - FIRST_LOOK_BACK_MS);
    const open = await venue.openOrders(trader.account);
    const fills = await venue.fills(trader.account, new Date(from.getTime() - FILLS_OVERLAP_MS));
    const ours = await store.knownOrders(
      this.#ref,
      scope,
      [...open, ...fills].flatMap((x) => (x.orderId === undefined ? [] : [x.orderId])),
      [...open, ...fills].map((x) => x.venueOrderId),
    );
    const liveIds = new Set(live.map((o) => o.order.id));
    const named = fills.flatMap((f) => {
      const id =
        (f.orderId !== undefined && ours.ids.has(f.orderId) ? f.orderId : undefined) ??
        ours.byVenueId.get(f.venueOrderId);
      return id === undefined || liveIds.has(id) ? [] : [id];
    });
    const earlier = await store.ordersByIds(this.#ref, [...new Set(named)]);
    const orders = [...live, ...earlier].map((o) => o.order);
    const result = reconcile({ now, orders, ours, open, fills });

    const conflicts: TradeEvent[] = [];
    const updated = new Map(orders.map((o) => [o.id, applyAll(o, result.events.get(o.id) ?? [], conflicts)]));
    await this.#lookUp(trader.account, result.lookups, updated, conflicts);
    const changed = [...updated.values()].filter((o) => orders.find((before) => before.id === o.id) !== o);

    await store.saveReconciliation(this.#ref, scope, {
      orders: changed,
      fills: result.fills,
      positions: account.positions,
      funding: await this.#funding(trader.account, account, cursors.positions, cursors.lastFundingAt, now),
      events: conflicts,
    });
    const foreign = foreignEvents(result.foreignOrders, result.foreignFills);
    if (foreign.length > 0) {
      await store.foreignActivity(this.#ref, scope, {
        events: foreign,
        orders: result.foreignOrders.length,
        trades: result.foreignFills.length,
        venueName: this.#deps.info.name,
      });
    }
    const released = changed.some((o) => live.some((w) => w.managedBy === o.id && w.order.status === 'pending'));
    return (await this.#endOrphans(live, orphanedExits(armedExits(live), account.positions), now)) || released;
  }

  /**
   * One cancels the other, for any venue: exits whose position is gone end. A managed exit ends here
   * (it is not on the venue), with its stop; the others are cancelled on the venue.
   */
  async #endOrphans(live: readonly StoredOrder[], ids: readonly string[], now: Date): Promise<boolean> {
    if (ids.length === 0) return false;
    const { store } = this.#deps;
    const ended = new Set(ids);
    const managed = live.filter((o) => ended.has(o.order.id) && o.order.execution === 'synthetic');
    await store.saveOrders(
      this.#ref,
      managed.map((o) => ({ ...o.order, status: 'cancelled', reason: 'the position is closed', updatedAt: now })),
    );
    const managedIds = new Set(managed.map((o) => o.order.id));
    const onVenue = live.filter(
      (o) =>
        o.order.execution === 'native' &&
        (ended.has(o.order.id) || (o.managedBy !== null && managedIds.has(o.managedBy))),
    );
    await store.requestCancels(
      this.#ref,
      onVenue.map((o) => o.order.id),
    );
    return true;
  }

  /** Orders the venue no longer lists, one by one by their id: closed, or never arrived. */
  async #lookUp(address: string, ids: readonly string[], updated: Map<string, Order>, conflicts: TradeEvent[]) {
    for (const id of ids.slice(0, MAX_LOOKUPS)) {
      const order = updated.get(id);
      if (!order) continue;
      const view = await this.#deps.venue.orderById(address, id);
      updated.set(id, applyAll(order, eventsOfLookup(order, view, this.#deps.now()), conflicts));
    }
  }

  /** Funding payments since the last stored, while a position is or was held; every ten minutes. */
  async #funding(
    address: string,
    account: VenueAccountState,
    storedPositions: number,
    lastAt: Date | undefined,
    now: Date,
  ): Promise<readonly FundingPayment[]> {
    if (account.positions.length === 0 && storedPositions === 0) return [];
    if (now.getTime() - this.#fundingReadAt < FUNDING_EVERY_MS) return [];
    const since = lastAt ? new Date(lastAt.getTime() + 1) : new Date(now.getTime() - FIRST_LOOK_BACK_MS);
    const payments = await this.#deps.venue.funding(address, since);
    this.#fundingReadAt = now.getTime();
    return payments;
  }
}
