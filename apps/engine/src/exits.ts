import { randomUUID } from 'node:crypto';
import {
  decimal,
  DEFAULT_MANAGED_OPTIONS,
  dependencyOf,
  isFinalStatus,
  manageExit,
  NEW_MANAGED_STATE,
  newOrder,
  subtractDecimals,
  withCarrierFills,
  type ManagedContext,
  type ManagedOptions,
  type Order,
  type VenuePositionRecord,
} from '@defigents/core';
import { scopeOf, type TraderDeps } from './deps.ts';
import type { StoredOrder, WalletRef } from './store.ts';
import { TrailBoard } from './trail-board.ts';

/**
 * The exits the engine manages for one wallet (Agents 3-7a, ADR 0042): trailing stops, break-even
 * stops and time exits. Each is armed when its entry fills, and works through a real order on the
 * venue (its carrier): a stop, or a market close; the venue's own trailing stop where it has one
 * (ADR 0058), which is placed once. A moved stop is placed first, and the one it
 * replaces is cancelled only once the new one is on the venue, so there is always a stop there.
 * The sender sends what this places; the reconciliation tells how it went.
 */

const ZERO = decimal('0');
/** With no managed exit found, the next look is this much later. */
const IDLE_MS = 5000;
/** Statuses of a carrier that is on the venue. */
const ON_VENUE = new Set(['open', 'partially_filled']);

function isLive(o: StoredOrder): boolean {
  return !isFinalStatus(o.order.status) && !o.cancelRequested;
}

function carrierOf(order: Order, trails: TrailBoard): NonNullable<ManagedContext['carrier']> {
  const { type } = order.intent;
  if (type.kind === 'trailing') {
    const trailing = { distance: type.distance, told: trails.of(order) };
    return { id: order.id, triggerPrice: null, trailing };
  }
  return { id: order.id, triggerPrice: type.kind === 'trigger' ? type.triggerPrice : null };
}

export class ExitManager {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  readonly #options: ManagedOptions;
  readonly #trails: TrailBoard;
  #idleUntil = Number.NEGATIVE_INFINITY;

  constructor(
    deps: TraderDeps,
    ref: WalletRef,
    options: ManagedOptions = DEFAULT_MANAGED_OPTIONS,
    trails: TrailBoard = new TrailBoard(),
  ) {
    this.#deps = deps;
    this.#ref = ref;
    this.#options = options;
    this.#trails = trails;
  }

  /** One round over the wallet's managed exits; true when it placed or cancelled something. */
  async run(): Promise<boolean> {
    const { store } = this.#deps;
    const now = this.#deps.now();
    if (now.getTime() < this.#idleUntil) return false;
    const scope = scopeOf(this.#deps);
    const live = await store.liveOrders(this.#ref, scope);
    const managed = live.filter((o) => o.order.execution === 'synthetic' && !o.cancelRequested);
    if (managed.length === 0) {
      this.#idleUntil = now.getTime() + IDLE_MS;
      return false;
    }
    const armed = await this.#arm(live, managed, now);
    if (armed.length === 0) return false;
    const carriers = await store.managedOrders(
      this.#ref,
      armed.map((o) => o.order.id),
    );
    const positions = await store.positions(this.#ref, scope);
    let acted = false;
    for (const exit of armed) {
      const own = carriers.filter((c) => c.managedBy === exit.order.id);
      acted = (await this.#step(exit, own, positions, now)) || acted;
    }
    return acted;
  }

  /** Exits waiting for their entry become live once it filled, or end if it never did. */
  async #arm(live: readonly StoredOrder[], managed: readonly StoredOrder[], now: Date): Promise<StoredOrder[]> {
    const { store } = this.#deps;
    const waiting = managed.filter((o) => o.order.status === 'pending');
    const known = new Map(live.map((o) => [o.order.id, o.order]));
    const missing = waiting.flatMap((o) => (o.managedBy !== null && !known.has(o.managedBy) ? [o.managedBy] : []));
    for (const found of await store.ordersByIds(this.#ref, [...new Set(missing)])) {
      known.set(found.order.id, found.order);
    }
    const changed: Order[] = [];
    const armed = managed.filter((o) => o.order.status !== 'pending');
    for (const exit of waiting) {
      const dependency = exit.managedBy === null ? 'ready' : dependencyOf(known.get(exit.managedBy));
      if (dependency === 'wait') continue;
      const order: Order =
        dependency === 'ready'
          ? { ...exit.order, status: 'open', updatedAt: now }
          : { ...exit.order, status: 'cancelled', reason: 'its entry did not fill', updatedAt: now };
      changed.push(order);
      if (dependency === 'ready') armed.push({ ...exit, order });
    }
    await store.saveOrders(this.#ref, changed);
    return armed;
  }

  async #step(
    exit: StoredOrder,
    carriers: readonly StoredOrder[],
    positions: readonly VenuePositionRecord[],
    now: Date,
  ): Promise<boolean> {
    const { store, instruments, prices } = this.#deps;
    const order = withCarrierFills(
      exit.order,
      carriers.map((c) => c.order),
      now,
    );
    if (order !== exit.order) await store.saveOrders(this.#ref, [order]);
    const live = carriers.filter(isLive);
    if (order.status === 'filled') {
      await store.requestCancels(
        this.#ref,
        live.map((c) => c.order.id),
      );
      return live.length > 0;
    }
    const current = live.at(-1);
    const superseded = await this.#cancelSuperseded(live, current);
    const market = order.intent.market;
    const instrument = await instruments.get(market);
    if (!instrument) return superseded;
    const position = positions.find((p) => p.market === market);
    const state = exit.engineState ?? NEW_MANAGED_STATE;
    const step = manageExit(
      order.intent,
      state,
      {
        now,
        instrument,
        mark: prices.mark(market),
        position: position?.size ?? ZERO,
        entryPrice: position?.entryPrice ?? null,
        remaining: subtractDecimals(order.intent.size, order.filled),
        carrier: current === undefined ? null : carrierOf(current.order, this.#trails),
      },
      this.#options,
    );
    switch (step.kind) {
      case 'wait':
        if (step.state !== state) await store.saveManagedState(this.#ref, order.id, step.state);
        return superseded;
      case 'give-up':
        await store.saveOrders(this.#ref, [
          { ...order, status: 'expired', reason: `gave up: ${step.reason}`, updatedAt: now },
        ]);
        return superseded;
      case 'place': {
        const carrier = newOrder(randomUUID(), step.intent, 'native', now);
        // A bot's exit places its stops as the bot's.
        await store.addOrders(this.#ref, scopeOf(this.#deps), [
          { order: carrier, managedBy: order.id, origin: exit.origin, botId: exit.botId, triggeredAt: now },
        ]);
        await store.saveManagedState(this.#ref, order.id, step.state);
        return true;
      }
    }
  }

  /** Older stops of the exit are cancelled once the newest one is on the venue. */
  async #cancelSuperseded(live: readonly StoredOrder[], current: StoredOrder | undefined): Promise<boolean> {
    if (current === undefined || !ON_VENUE.has(current.order.status)) return false;
    const older = live.filter((c) => c !== current);
    await this.#deps.store.requestCancels(
      this.#ref,
      older.map((c) => c.order.id),
    );
    return older.length > 0;
  }
}
