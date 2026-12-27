import { randomUUID } from 'node:crypto';
import {
  closingIntent,
  compareDecimals,
  isFinalStatus,
  newOrder,
  type AssetId,
  type DecimalString,
  type VenuePositionRecord,
} from '@defigents/core';
import { scopeOf, tradingAccount, type TraderDeps } from './deps.ts';
import { FLATTEN_SLIPPAGE_BPS } from './flatten.ts';
import type { GuardView, StoredOrder, WalletRef } from './store.ts';
import { TrailBoard } from './trail-board.ts';
import { sizeToClose, unservedBy } from './unserved.ts';

/**
 * The stops of a venue where one may trigger and close nothing (`VenueFeatures.sureStops`, ADR 0057),
 * and everywhere the trailing stops the venue moves by itself, at the level it says (ADR 0058): when
 * the price has been past a stop for a while and its position is still open, the engine closes at
 * market what the stop was for, tells the members, and tries again until it is done. It looks with the
 * streamed marks and the positions of the last reconciliation; before it acts it reads the account
 * again and asks the venue what the stop did, so it never closes what no stop was for. What it saw is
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

/** The closes placed for the stops of a market, until they have done their work. */
interface Closing {
  readonly at: number;
  readonly orderIds: readonly string[];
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
  readonly #closing = new Map<AssetId, Closing>();
  /** Stops that did their part, though our own state does not say so yet. */
  #served: ReadonlySet<string> = new Set();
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
    this.#served = new Set(live.map((o) => o.order.id).filter((id) => this.#served.has(id)));
    const stops = live.filter((o) => isWatched(o, sureStops) && !this.#served.has(o.order.id));
    if (stops.length === 0 && this.#watched.size === 0) {
      this.#nextAt = now.getTime() + IDLE_MS;
      return false;
    }
    this.#nextAt = now.getTime() + LOOK_MS;
    const view = await store.guardView(this.#ref, scopeOf(this.#deps));
    this.#watched = this.#look([...stops, ...(await this.#gone(live))], view.positions, now);
    const markets = new Set([...this.#watched.values()].map((w) => w.stop.order.intent.market));
    for (const market of this.#closing.keys()) if (!markets.has(market)) this.#closing.delete(market);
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
    const since = Math.max(goneSince ?? pastSince, this.#closing.get(market)?.at ?? Number.NEGATIVE_INFINITY);
    return now.getTime() - since >= GRACE_MS;
  }

  /** Closes, at market, what the account still holds of it: one order per market. */
  async #close(due: readonly Watched[], now: Date): Promise<boolean> {
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    // Before the stops are looked up: one that fills in between only makes less to close.
    const { positions } = await this.#deps.venue.account(trader.account);
    let sends = false;
    for (const position of positions) {
      const missed = due.filter((w) => closes(w.stop, position) && isSame(w, position));
      if (missed.length > 0 && (await this.#closeMissed(trader.account, position, missed, now))) sends = true;
    }
    return sends;
  }

  async #closeMissed(
    account: string,
    position: VenuePositionRecord,
    due: readonly Watched[],
    now: Date,
  ): Promise<boolean> {
    const { instruments, prices, store, info } = this.#deps;
    const { market } = position;
    const instrument = await instruments.get(market);
    const mark = prices.mark(market);
    const [first] = due;
    if (!first || !instrument || mark === null) return false;
    const earlier = this.#closing.get(market)?.orderIds ?? [];
    const dueStops = due.map((w) => w.stop);
    const { missing, stops } = await unservedBy(this.#deps, this.#ref, account, dueStops, earlier);
    const size = sizeToClose(instrument, position.size, missing, mark.price, info.wholePositions);
    if (size === null) return this.#finish(market, dueStops, earlier.length > 0 ? stops : []);
    const intent = closingIntent(instrument, position.size, size, mark.price, FLATTEN_SLIPPAGE_BPS);
    const order = newOrder(randomUUID(), intent, 'native', now);
    const missed = due.find((w) => w.stop.order.id === stops[0]?.order.id) ?? first;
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
        again: earlier.length > 0,
        stopId: missed.stop.order.id,
      },
    );
    this.#closing.set(market, { at: now.getTime(), orderIds: [...earlier, order.id] });
    return true;
  }

  /**
   * Nothing is left to close for these stops: they are not watched any more. Those the engine closed
   * for are taken off, or they could still fire on the rest of the position. True when it asked to.
   */
  async #finish(market: AssetId, stops: readonly StoredOrder[], replaced: readonly StoredOrder[]): Promise<boolean> {
    const ids = new Set(stops.map((o) => o.order.id));
    this.#served = new Set([...this.#served, ...ids]);
    this.#watched = new Map([...this.#watched].filter(([id]) => !ids.has(id)));
    this.#closing.delete(market);
    if (replaced.length === 0) return false;
    await this.#deps.store.requestCancels(
      this.#ref,
      replaced.map((o) => o.managedBy ?? o.order.id),
    );
    return true;
  }
}
