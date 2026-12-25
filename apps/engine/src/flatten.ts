import { randomUUID } from 'node:crypto';
import {
  closingIntent,
  isFinalStatus,
  newOrder,
  wholePosition,
  type AssetId,
  type DecimalString,
  type Instrument,
  type OrderIntent,
  type VenuePositionRecord,
} from '@defigents/core';
import { scopeOf, tradingAccount, type TraderDeps } from './deps.ts';
import type { EngineOrder, FlattenRequest, StoredOrder, WalletRef } from './store.ts';

/**
 * "Flatten" of one wallet on the venue (Agents 3-7b, ADR 0042): every order of the wallet is
 * cancelled and every position closed with a reduce-only market order, again and again until the
 * account is flat, or until it gives up and says why. It runs before each send round, so its closes
 * leave in the same round; the signer signs them without a mandate, while paused too.
 */

/** A close that ended without closing the position is placed again after this. */
const RETRY_AFTER_MS = 10_000;
/** Closing orders per flatten, at most... */
const MAX_CLOSES = 12;
/** ...and the time it may take. */
const GIVE_UP_MS = 3 * 60_000;
/** How far from the mark a close may fill: an emergency wants the fill more than the price. */
export const FLATTEN_SLIPPAGE_BPS = 300;
/** A streamed mark older than this is not used: the venue's marks are read instead. */
const MAX_MARK_AGE_MS = 15_000;

interface Closable {
  readonly position: VenuePositionRecord;
  readonly instrument: Instrument;
  readonly size: DecimalString;
}

/** Positions that can still be closed: dust under the venue's lot cannot. */
async function closable(deps: TraderDeps, positions: readonly VenuePositionRecord[]): Promise<Closable[]> {
  const result: Closable[] = [];
  for (const position of positions) {
    const instrument = await deps.instruments.get(position.market);
    const size = instrument ? wholePosition(instrument, position.size) : null;
    if (instrument && size !== null) result.push({ position, instrument, size });
  }
  return result;
}

export class Flattener {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  /** The last close placed per market: when, and its id (its reason tells why a flatten failed). */
  readonly #placed = new Map<AssetId, { at: number; id: string }>();

  constructor(deps: TraderDeps, ref: WalletRef) {
    this.#deps = deps;
    this.#ref = ref;
  }

  /** One round of the open flatten, if any; true when it placed closes or asked for cancels. */
  async run(): Promise<boolean> {
    const { store, venue } = this.#deps;
    const scope = scopeOf(this.#deps);
    const flatten = await store.openFlatten(this.#ref, scope);
    if (!flatten) return false;
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    const now = this.#deps.now();
    const live = await store.liveOrders(this.#ref, scope);
    // Everything that is not a close of this flatten ends: entries, exits, the guard's reductions.
    const others = live.filter((o) => o.origin !== 'flatten');
    const toCancel = others.filter((o) => !o.cancelRequested).map((o) => o.order.id);
    await store.requestCancels(this.#ref, toCancel);
    const account = await venue.account(trader.account);
    const open = await closable(this.#deps, account.positions);
    const positions = Math.max(flatten.positions, open.length);
    const closing = live.filter((o) => o.origin === 'flatten');
    if (open.length === 0 && others.length === 0 && closing.length === 0) {
      await this.#finish(flatten, 'done', null, positions);
      return toCancel.length > 0;
    }
    if (now.getTime() - flatten.requestedAt.getTime() > GIVE_UP_MS || flatten.closes >= MAX_CLOSES) {
      if (closing.length === 0) {
        await this.#finish(flatten, 'failed', await this.#whyNot(open.length, others.length), positions);
        return toCancel.length > 0;
      }
    }
    const closes = await this.#closes(open, closing, flatten, now);
    if (closes.length > 0) await store.addOrders(this.#ref, scope, closes);
    if (closes.length > 0 || positions !== flatten.positions) {
      await store.saveFlattenProgress(this.#ref, flatten.id, {
        closes: flatten.closes + closes.length,
        positions,
      });
    }
    return closes.length > 0 || toCancel.length > 0;
  }

  /** A close for every position without one on its way, at most one per market every few seconds. */
  async #closes(
    open: readonly Closable[],
    closing: readonly StoredOrder[],
    flatten: FlattenRequest,
    now: Date,
  ): Promise<EngineOrder[]> {
    const busy = new Set(closing.filter((o) => !isFinalStatus(o.order.status)).map((o) => o.order.intent.market));
    const room = MAX_CLOSES - flatten.closes;
    const due = open.filter(({ position }) => {
      const last = this.#placed.get(position.market);
      return !busy.has(position.market) && (last === undefined || now.getTime() - last.at >= RETRY_AFTER_MS);
    });
    const marks =
      due.length > 0
        ? await this.#marks(
            due.map((d) => d.position.market),
            now,
          )
        : new Map<AssetId, DecimalString>();
    const result: EngineOrder[] = [];
    for (const { position, instrument, size } of due.slice(0, Math.max(0, room))) {
      const mark = marks.get(position.market);
      if (mark === undefined) continue;
      const intent: OrderIntent = closingIntent(instrument, position.size, size, mark, FLATTEN_SLIPPAGE_BPS);
      const order = newOrder(randomUUID(), intent, 'native', now);
      this.#placed.set(position.market, { at: now.getTime(), id: order.id });
      result.push({ order, managedBy: null, origin: 'flatten', triggeredAt: now });
    }
    return result;
  }

  /** The streamed marks when fresh, else the venue's marks, read once. */
  async #marks(markets: readonly AssetId[], now: Date): Promise<Map<AssetId, DecimalString>> {
    const result = new Map<AssetId, DecimalString>();
    for (const market of markets) {
      const mark = this.#deps.prices.mark(market);
      if (mark && now.getTime() - mark.at.getTime() <= MAX_MARK_AGE_MS) result.set(market, mark.price);
    }
    if (result.size === markets.length) return result;
    for (const tick of await this.#deps.venue.marks()) {
      if (markets.includes(tick.market) && !result.has(tick.market)) result.set(tick.market, tick.price);
    }
    return result;
  }

  /** Why a flatten gives up: the last close's refusal when there is one. */
  async #whyNot(positions: number, orders: number): Promise<string> {
    const ids = [...this.#placed.values()].map((p) => p.id);
    const last = await this.#deps.store.ordersByIds(this.#ref, ids);
    const refused = last.find((o) => o.order.status === 'rejected' && o.order.reason !== null);
    if (refused?.order.reason) return refused.order.reason;
    if (positions > 0)
      return positions === 1 ? 'a position is still open' : `${String(positions)} positions are still open`;
    return orders === 1 ? 'an order is still being cancelled' : `${String(orders)} orders are still being cancelled`;
  }

  async #finish(
    flatten: FlattenRequest,
    status: 'done' | 'failed',
    reason: string | null,
    positions: number,
  ): Promise<void> {
    const closes = flatten.closes;
    await this.#deps.store.finishFlatten(this.#ref, flatten.id, {
      status,
      reason,
      closes,
      positions,
      venueName: this.#deps.info.name,
    });
    this.#placed.clear();
  }
}
