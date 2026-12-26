import { randomUUID } from 'node:crypto';
import {
  closingIntent,
  compareDecimals,
  isFinalStatus,
  newOrder,
  wholePosition,
  type AssetId,
  type DecimalString,
  type VenuePositionRecord,
} from '@defigents/core';
import { scopeOf, tradingAccount, type TraderDeps } from './deps.ts';
import { FLATTEN_SLIPPAGE_BPS } from './flatten.ts';
import type { GuardView, StoredOrder, WalletRef } from './store.ts';
import { TrailBoard } from './trail-board.ts';

/**
 * The stops of a venue where one may trigger and close nothing (`VenueFeatures.sureStops`, ADR 0057),
 * and everywhere the trailing stops the venue moves by itself, at the level it says (ADR 0058): when
 * the price has been past a stop for a while and its position is still open, the engine closes it at
 * market, tells the members, and tries again until it is gone. It looks with the streamed marks and
 * the positions of the last reconciliation, and reads the account again before it acts. What it saw is
 * kept in memory: after a restart it starts from the stops still live.
 */

/** How often it looks while there is a stop to watch... */
const LOOK_MS = 2000;
/** ...and while there is none. */
const IDLE_MS = 5000;
/** How long the venue has to carry out a stop that triggered, and a close of ours to do its work. */
export const GRACE_MS = 45_000;
/** A mark older than this says nothing. */
const MAX_MARK_AGE_MS = 15_000;

interface Watched {
  readonly stop: StoredOrder;
  /** The position it protects, told from a later one of the same market by its entry price. */
  readonly entryPrice: DecimalString | null;
  /** Since when the price is past it; null while it is not. */
  readonly pastSince: number | null;
  /** The price it was seen to trigger at. */
  readonly trigger: DecimalString | null;
  /** When the venue was seen without it, though nobody asked. */
  readonly goneSince: number | null;
}

const NEW = { pastSince: null, trigger: null, goneSince: null } as const;

/** A stop that has left for the venue and that nobody wants gone. */
function isWatched(o: StoredOrder, sureStops: boolean): boolean {
  const { status, execution, intent } = o.order;
  const { type } = intent;
  const mayFail = type.kind === 'trailing' || (!sureStops && type.kind === 'trigger' && type.trigger === 'stop');
  return mayFail && execution === 'native' && status !== 'pending' && !o.cancelRequested;
}

function closes({ order }: StoredOrder, position: VenuePositionRecord): boolean {
  const long = !position.size.startsWith('-');
  return order.intent.market === position.market && order.intent.side === (long ? 'sell' : 'buy');
}

/** The position the stop was seen protecting, not a later one of the market. */
function isSame({ entryPrice }: Watched, position: VenuePositionRecord): boolean {
  if (entryPrice === null || position.entryPrice === null) return entryPrice === position.entryPrice;
  return compareDecimals(entryPrice, position.entryPrice) === 0;
}

export class StopWatch {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  readonly #trails: TrailBoard;
  #watched: ReadonlyMap<string, Watched> = new Map();
  /** When a close was last placed, per market. */
  readonly #closedAt = new Map<AssetId, number>();
  #nextAt = Number.NEGATIVE_INFINITY;

  constructor(deps: TraderDeps, ref: WalletRef, trails: TrailBoard = new TrailBoard()) {
    this.#deps = deps;
    this.#ref = ref;
    this.#trails = trails;
  }

  /** Where a stop triggers; null for a trailing one the venue has not told of, or that does not follow yet. */
  #triggerOf({ order }: StoredOrder): DecimalString | null {
    const { type } = order.intent;
    if (type.kind === 'trigger') return type.triggerPrice;
    return this.#trails.of(order)?.level ?? null;
  }

  /** One look at the wallet's stops; true when it placed a close (a send follows). */
  async run(): Promise<boolean> {
    const { store } = this.#deps;
    const now = this.#deps.now();
    if (now.getTime() < this.#nextAt) return false;
    const live = await store.liveOrders(this.#ref, scopeOf(this.#deps));
    const { sureStops } = this.#deps.venue.features;
    const stops = live.filter((o) => isWatched(o, sureStops));
    if (stops.length === 0 && this.#watched.size === 0) {
      this.#nextAt = now.getTime() + IDLE_MS;
      return false;
    }
    this.#nextAt = now.getTime() + LOOK_MS;
    const view = await store.guardView(this.#ref, scopeOf(this.#deps));
    this.#watched = this.#look([...stops, ...(await this.#gone(live))], view.positions, now);
    const due = [...this.#watched.values()].filter((w) => this.#isDue(w, view, now));
    return due.length > 0 && (await this.#close(due, now));
  }

  /** Stops watched so far that the venue no longer has: neither filled nor cancelled by us. */
  async #gone(live: readonly StoredOrder[]): Promise<readonly StoredOrder[]> {
    const liveIds = new Set(live.map((o) => o.order.id));
    const ids = [...this.#watched.keys()].filter((id) => !liveIds.has(id));
    const ended = ids.length === 0 ? [] : await this.#deps.store.ordersByIds(this.#ref, ids);
    return ended.filter((o) => !o.cancelRequested && o.order.status !== 'filled');
  }

  /** Each stop with the position it protects, and since when the price is past it. */
  #look(
    stops: readonly StoredOrder[],
    positions: readonly VenuePositionRecord[],
    now: Date,
  ): ReadonlyMap<string, Watched> {
    const watched = new Map<string, Watched>();
    for (const stop of stops) {
      const position = positions.find((p) => closes(stop, p));
      const known = this.#watched.get(stop.order.id);
      // Its position is over, or another one took its place.
      if (position === undefined || (known !== undefined && !isSame(known, position))) continue;
      const before = known ?? { ...NEW, stop, entryPrice: position.entryPrice };
      const ended = isFinalStatus(stop.order.status);
      const next: Watched = {
        ...before,
        stop,
        trigger: this.#triggerOf(stop) ?? before.trigger,
        pastSince: this.#pastSince(before, stop, ended, now),
        goneSince: ended ? (before.goneSince ?? now.getTime()) : null,
      };
      // One that went without its price being reached did not trigger: the members were told it ended.
      if (!ended || next.pastSince !== null) watched.set(stop.order.id, next);
    }
    return watched;
  }

  #pastSince({ pastSince }: Watched, stop: StoredOrder, ended: boolean, now: Date): number | null {
    // Once the venue took it off, the price may well have come back: it had triggered.
    if (ended) return pastSince;
    const trigger = this.#triggerOf(stop);
    const mark = this.#deps.prices.mark(stop.order.intent.market);
    if (trigger === null || mark === null || now.getTime() - mark.at.getTime() > MAX_MARK_AGE_MS) return pastSince;
    const distance = compareDecimals(mark.price, trigger);
    const past = stop.order.intent.side === 'sell' ? distance <= 0 : distance >= 0;
    return past ? (pastSince ?? now.getTime()) : null;
  }

  #isDue({ stop, pastSince, goneSince }: Watched, view: GuardView, now: Date): boolean {
    const { market } = stop.order.intent;
    if (pastSince === null || view.flattening || view.reducing.has(market)) return false;
    const since = Math.max(goneSince ?? pastSince, this.#closedAt.get(market) ?? Number.NEGATIVE_INFINITY);
    return now.getTime() - since >= GRACE_MS;
  }

  /** Closes, at market, the positions the account still holds: one order per market. */
  async #close(due: readonly Watched[], now: Date): Promise<boolean> {
    const { venue, instruments, prices, store, info } = this.#deps;
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    const { positions } = await venue.account(trader.account);
    let placed = false;
    for (const position of positions) {
      const missed = due.find((w) => closes(w.stop, position) && isSame(w, position));
      const instrument = missed && (await instruments.get(position.market));
      const mark = prices.mark(position.market);
      const size = instrument ? wholePosition(instrument, position.size) : null;
      if (!missed || !instrument || mark === null || size === null) continue;
      const intent = closingIntent(instrument, position.size, size, mark.price, FLATTEN_SLIPPAGE_BPS);
      const order = newOrder(randomUUID(), intent, 'native', now);
      await store.missedStop(
        this.#ref,
        scopeOf(this.#deps),
        { order, managedBy: null, origin: 'guard', triggeredAt: now },
        {
          venue: info.name,
          market: instrument.symbol,
          side: position.size.startsWith('-') ? 'short' : 'long',
          size,
          trigger: missed.trigger ?? '',
          again: this.#closedAt.has(position.market),
          stopId: missed.stop.order.id,
        },
      );
      this.#closedAt.set(position.market, now.getTime());
      placed = true;
    }
    return placed;
  }
}
