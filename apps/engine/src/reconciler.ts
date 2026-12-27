import {
  applyOrderEvent,
  compareDecimals,
  decimal,
  eventsOfLookup,
  isFinalStatus,
  NEVER_ARRIVED,
  OrderStateError,
  orphanedExits,
  ownerOf,
  reconcile,
  stopsToTakeOff,
  type ArmedExit,
  type FundingPayment,
  type OpenVenueOrder,
  type Order,
  type OrderEvent,
  type OurOrders,
  type ReconcileInput,
  type Reconciliation,
  type VenueAccountState,
  type VenueFillRecord,
} from '@defigents/core';
import { scopeOf, tradingAccount, type TraderDeps } from './deps.ts';
import type { SeenIds, StoredOrder, TradeEvent, WalletRef } from './store.ts';
import { TrailBoard } from './trail-board.ts';

/**
 * Reconciliation of one wallet with the venue (ADR 0042): the venue is the truth. Its open orders
 * and fills move our orders on; orders it does not list are looked up by their id; its positions
 * replace ours; funding is read while something is held. Orders or trades that are not ours pause
 * the wallet and alert its members: someone else has its keys. So does an order nobody can say
 * anything about, on a venue whose lookup is not proven yet (ADR 0051).
 */

const ZERO = decimal('0');
/** Fills are read again a little before the last one seen: the venue may list them late. */
const FILLS_OVERLAP_MS = 2 * 60_000;
/** With nothing seen yet, how far back the first reading goes. */
const FIRST_LOOK_BACK_MS = 24 * 3_600_000;
const FUNDING_EVERY_MS = 10 * 60_000;
/** Lookups by id cost weight: the rest wait for the next reconciliation. */
const MAX_LOOKUPS = 10;
/** Where the lookup is not proven yet, an order not found is given this much longer to appear. */
const UNPROVEN_GRACE_MS = 60_000;
/** Where the engine ends the exits itself, their position must have been gone for this long: a reading may be late. */
const GONE_FOR_MS = 10_000;

/** Statuses of an order on the venue: resting, or waiting for its trigger. */
const ON_VENUE = new Set(['open', 'partially_filled']);

/**
 * Exits that were live before this reconciliation read the account: managed exits armed, and stops
 * or take profits standing on their own. Those sent with their entry are the venue's to cancel, or
 * the engine's once the entry is over where the venue does not (`VenueFeatures.endsExits`).
 */
function armedExits(live: readonly StoredOrder[], venueEndsThem: boolean): ArmedExit[] {
  const liveIds = new Set(live.map((o) => o.order.id));
  return live
    .filter((o) => {
      const { order } = o;
      if (!order.intent.reduceOnly || o.cancelRequested) return false;
      if (order.execution === 'synthetic') return order.status === 'open';
      const onItsOwn = o.parentId === null || (!venueEndsThem && !liveIds.has(o.parentId));
      return onItsOwn && ON_VENUE.has(order.status);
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

/** Our orders with the venue ids just learned. */
function withIdsOf(ours: OurOrders, orders: Iterable<Order>): OurOrders {
  const byVenueId = new Map(ours.byVenueId);
  for (const { id, venueOrderId, sentAs } of orders) {
    for (const known of [venueOrderId, sentAs]) if (known !== null) byVenueId.set(known, id);
  }
  return { ...ours, byVenueId };
}

const present = (ids: readonly (string | undefined)[]): string[] => ids.filter((id) => id !== undefined);

function seenIn(open: readonly OpenVenueOrder[], fills: readonly VenueFillRecord[]): SeenIds {
  const all = [...open, ...fills];
  return {
    ids: present(all.map((x) => x.orderId)),
    venueOrderIds: present(all.flatMap((x) => [x.venueOrderId, x.sentAs])),
    fillIds: fills.filter((f) => f.orderId === undefined && f.sentAs === undefined).map((f) => f.id),
  };
}

/** The venue ids known to be of any order of ours but this one. */
const idsOfOthers = (id: string, { byVenueId }: OurOrders): ReadonlySet<string> =>
  new Set([...byVenueId].flatMap(([venueOrderId, owner]) => (owner === id ? [] : [venueOrderId])));

/** What the lookups found out. */
interface LookedUp {
  /** An order goes on under another id, or got its first: what was left out may be its. */
  readonly renumbered: boolean;
  /** Sent, never answered and not found. */
  readonly lost: readonly Order[];
}

export class Reconciler {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  readonly #trails: TrailBoard;
  /** Since when each exit has been without a position to close. */
  #orphans: ReadonlyMap<string, number> = new Map();
  #fundingReadAt = Number.NEGATIVE_INFINITY;

  constructor(deps: TraderDeps, ref: WalletRef, trails: TrailBoard = new TrailBoard()) {
    this.#deps = deps;
    this.#ref = ref;
    this.#trails = trails;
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
    this.#trails.read(open);
    const fills = await venue.fills(trader.account, new Date(from.getTime() - FILLS_OVERLAP_MS));
    const ours = await store.knownOrders(this.#ref, scope, seenIn(open, fills));
    const liveIds = new Set(live.map((o) => o.order.id));
    const named = fills.flatMap((f) => {
      const id = ownerOf(ours, f, f.id);
      return id === null || liveIds.has(id) ? [] : [id];
    });
    const earlier = await store.ordersByIds(this.#ref, [...new Set(named)]);
    const { stableIds, exactSizes } = venue.features;
    const read = { now, ours, open, fills, stableIds, exactSizes };
    const { result, changed, conflicts } = await this.#compare(trader.account, [...live, ...earlier], read);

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
    // An entry filled: its steps leave. An order taken off for another price: the new one leaves.
    const released = changed.some((o) =>
      live.some((w) => (w.managedBy === o.id || w.replaces === o.id) && w.order.status === 'pending'),
    );
    const moved = await this.#takeOffMoved(live, changed);
    return (await this.#endOrphans(live, this.#orphaned(live, account, now), now)) || moved || released;
  }

  /**
   * Stops moved to another price: the old one is taken off once the new one is on the venue; the new
   * one, when the old one closed its part first (ADR 0053).
   */
  async #takeOffMoved(live: readonly StoredOrder[], changed: readonly Order[]): Promise<boolean> {
    const now = new Map(changed.map((o) => [o.id, o]));
    const ids = stopsToTakeOff(live.map((o) => ({ ...o, order: now.get(o.order.id) ?? o.order })));
    const asked = ids.filter((id) => live.some((o) => o.order.id === id && !o.cancelRequested));
    await this.#deps.store.requestCancels(this.#ref, asked);
    return asked.length > 0;
  }

  /**
   * What the venue's answers mean for our orders: compared once, then again with what the lookups
   * found, when an order got its id, or a stop triggered and goes on under another.
   */
  async #compare(
    address: string,
    stored: readonly StoredOrder[],
    read: Omit<ReconcileInput, 'orders'>,
  ): Promise<{ result: Reconciliation; changed: readonly Order[]; conflicts: readonly TradeEvent[] }> {
    const before = new Map(stored.map((o) => [o.order.id, o.order]));
    const updated = new Map(before);
    const conflicts: TradeEvent[] = [];
    const compared = (ours: OurOrders): Reconciliation => {
      const result = reconcile({ ...read, ours, orders: [...updated.values()] });
      for (const [id, events] of result.events) {
        const order = updated.get(id);
        if (order) updated.set(id, applyAll(order, events, conflicts));
      }
      return result;
    };
    let result = compared(read.ours);
    const { renumbered, lost } = await this.#lookUp(address, result.lookups, updated, read.ours, conflicts);
    if (renumbered) result = compared(withIdsOf(read.ours, updated.values()));
    // Told before they are written as over: after that nobody would look for them again.
    await this.#tellLost(lost, stored);
    return { result, changed: [...updated.values()].filter((o) => before.get(o.id) !== o), conflicts };
  }

  /** The exits whose position is gone; where the venue's readings may be late, only once it stays so. */
  #orphaned(live: readonly StoredOrder[], account: VenueAccountState, now: Date): readonly string[] {
    const { endsExits } = this.#deps.venue.features;
    const ids = orphanedExits(armedExits(live, endsExits), account.positions);
    if (endsExits) return ids;
    const at = now.getTime();
    this.#orphans = new Map(ids.map((id) => [id, this.#orphans.get(id) ?? at]));
    return ids.filter((id) => at - (this.#orphans.get(id) ?? at) >= GONE_FOR_MS);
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
  async #lookUp(
    address: string,
    ids: readonly string[],
    updated: Map<string, Order>,
    ours: OurOrders,
    conflicts: TradeEvent[],
  ): Promise<LookedUp> {
    const { venue } = this.#deps;
    const graceMs = venue.features.provenLookup ? 0 : UNPROVEN_GRACE_MS;
    const lost: Order[] = [];
    let renumbered = false;
    for (const id of ids.slice(0, MAX_LOOKUPS)) {
      const order = updated.get(id);
      // Its last fill has just been read: nothing more to know.
      if (!order || isFinalStatus(order.status)) continue;
      const taken = idsOfOthers(id, withIdsOf(ours, updated.values()));
      const view = await venue.findOrder(address, { ...order, taken });
      const events = eventsOfLookup(order, view, this.#deps.now(), graceMs);
      const after = applyAll(order, events, conflicts);
      updated.set(id, after);
      const identified = order.venueOrderId === null && after.venueOrderId !== null;
      renumbered ||= identified || events.some((e) => e.type === 'renumbered');
      if (after.status === 'expired' && after.reason === NEVER_ARRIVED) lost.push(order);
    }
    return { renumbered, lost };
  }

  /**
   * "Not found" is taken at its word only where the lookup is proven. Elsewhere the order may be on
   * the venue all the same: the wallet stops until someone has looked. An exit the venue answered
   * for (`submitted` with its entry) can only be gone with it.
   */
  async #tellLost(lost: readonly Order[], stored: readonly StoredOrder[]): Promise<void> {
    const { store, venue, info, instruments } = this.#deps;
    if (venue.features.provenLookup) return;
    const lostIds = new Set(lost.map((o) => o.id));
    for (const order of lost) {
      const parentId = stored.find((o) => o.order.id === order.id)?.parentId ?? null;
      if (parentId !== null && (lostIds.has(parentId) || order.status !== 'unknown')) continue;
      const { market } = order.intent;
      const symbol = (await instruments.get(market))?.symbol ?? market;
      await store.unansweredOrder(this.#ref, scopeOf(this.#deps), { order, symbol, venueName: info.name });
    }
  }

  /**
   * Funding payments since the last stored, while a position is held, every ten minutes; and once
   * more when the last one closes: a payment may have come in between.
   */
  async #funding(
    address: string,
    account: VenueAccountState,
    storedPositions: number,
    lastAt: Date | undefined,
    now: Date,
  ): Promise<readonly FundingPayment[]> {
    if (account.positions.length === 0 && storedPositions === 0) return [];
    const closed = account.positions.length === 0;
    if (!closed && now.getTime() - this.#fundingReadAt < FUNDING_EVERY_MS) return [];
    const since = lastAt ? new Date(lastAt.getTime() + 1) : new Date(now.getTime() - FIRST_LOOK_BACK_MS);
    const payments = await this.#deps.venue.funding(address, since);
    this.#fundingReadAt = now.getTime();
    return payments;
  }
}
