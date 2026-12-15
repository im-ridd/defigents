import {
  applyOrderEvent,
  compareDecimals,
  decimal,
  eventsOfLookup,
  OrderStateError,
  reconcile,
  type FundingPayment,
  type Order,
  type OrderEvent,
  type VenueAccountState,
  type VenueFillRecord,
} from '@defigents/core';
import { scopeOf, type TraderDeps } from './deps.ts';
import type { EngineWallet, StoredOrder, TradeEvent, WalletRef } from './store.ts';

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

  async run(): Promise<void> {
    const { store, venue } = this.#deps;
    const scope = scopeOf(this.#deps);
    const wallet = await store.wallet(this.#ref);
    if (!wallet) return;
    const live = await store.liveOrders(this.#ref, scope);
    const cursors = await store.cursors(this.#ref, scope);
    const account = await venue.account(wallet.address);
    if (isIdle(account, live, cursors.positions)) return;

    const now = this.#deps.now();
    const sent = earliest(...live.map((o) => o.submittedAt));
    const from = earliest(cursors.lastFillAt, sent) ?? new Date(now.getTime() - FIRST_LOOK_BACK_MS);
    const open = await venue.openOrders(wallet.address);
    const fills = await venue.fills(wallet.address, new Date(from.getTime() - FILLS_OVERLAP_MS));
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
    await this.#lookUp(wallet, result.lookups, updated, conflicts);
    const changed = [...updated.values()].filter((o) => orders.find((before) => before.id === o.id) !== o);

    await store.saveReconciliation(this.#ref, scope, {
      orders: changed,
      fills: result.fills,
      positions: account.positions,
      funding: await this.#funding(wallet, account, cursors.positions, cursors.lastFundingAt, now),
      events: conflicts,
    });
    const foreign = foreignEvents(result.foreignOrders, result.foreignFills);
    if (foreign.length > 0) {
      await store.foreignActivity(this.#ref, scope, {
        events: foreign,
        orders: result.foreignOrders.length,
        trades: result.foreignFills.length,
        venueName: this.#deps.venueName,
      });
    }
  }

  /** Orders the venue no longer lists, one by one by their id: closed, or never arrived. */
  async #lookUp(wallet: EngineWallet, ids: readonly string[], updated: Map<string, Order>, conflicts: TradeEvent[]) {
    for (const id of ids.slice(0, MAX_LOOKUPS)) {
      const order = updated.get(id);
      if (!order) continue;
      const view = await this.#deps.venue.orderById(wallet.address, id);
      updated.set(id, applyAll(order, eventsOfLookup(order, view, this.#deps.now()), conflicts));
    }
  }

  /** Funding payments since the last stored, while a position is or was held; every ten minutes. */
  async #funding(
    wallet: EngineWallet,
    account: VenueAccountState,
    storedPositions: number,
    lastAt: Date | undefined,
    now: Date,
  ): Promise<readonly FundingPayment[]> {
    if (account.positions.length === 0 && storedPositions === 0) return [];
    if (now.getTime() - this.#fundingReadAt < FUNDING_EVERY_MS) return [];
    const since = lastAt ? new Date(lastAt.getTime() + 1) : new Date(now.getTime() - FIRST_LOOK_BACK_MS);
    const payments = await this.#deps.venue.funding(wallet.address, since);
    this.#fundingReadAt = now.getTime();
    return payments;
  }
}
