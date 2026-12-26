import {
  compareDecimals,
  decimal,
  type AssetId,
  type OrderToFind,
  type OrderType,
  type SubmitOutcome,
  type TrailView,
  type VenueOrderRequest,
  type VenueOrderView,
} from '@defigents/core';
import { z } from 'zod';
import type { HyperliquidApi, RawOpenOrder, RawPastOrder } from './api.ts';

/**
 * Hyperliquid's own trailing stop (ADR 0058): an action of its own, that the venue moves after the
 * mark and ends with the position. It takes no client id, so only the venue's tells which is ours.
 */

type Trailing = Extract<OrderType, { kind: 'trailing' }>;

export const TRAILING_ORDER = 'Trailing Stop Market';

/** The venue's clock and ours. */
const CLOCK_SLACK_MS = 3000;
/** The market order of one that fired, should it have an id of its own, is written this close to it. */
const TAKES_PLACE_WITHIN_MS = 5000;

/** The states of a stop whose price came. */
export const FIRED: ReadonlySet<string> = new Set(['triggered', 'filled']);

const isTrailing = (order: Pick<RawOpenOrder, 'orderType'>): boolean => order.orderType === TRAILING_ORDER;
const sideOf = (raw: 'A' | 'B'): 'buy' | 'sell' => (raw === 'B' ? 'buy' : 'sell');

export function trailingAction(
  { intent }: VenueOrderRequest,
  { distance, activationPrice }: Trailing,
  asset: number,
): Record<string, unknown> {
  return {
    type: 'trailingStop',
    asset,
    isBuy: intent.side === 'buy',
    sz: intent.size,
    reduceOnly: intent.reduceOnly,
    retracement: distance.unit === 'bps' ? { pct: `${String(distance.value / 100)}%` } : { px: distance.value },
    activationPx: activationPrice,
  };
}

const Refusal = z.object({ error: z.string().min(1) });
/** Its answer names the order, without the list of statuses the other orders have. */
const Answer = z.object({
  type: z.literal('trailingStop'),
  data: z.union([
    z.object({ oid: z.number().int().nonnegative() }),
    Refusal,
    z.object({ status: Refusal }).transform((data) => data.status),
  ]),
});

/** Undefined when the answer is not about a trailing stop. */
export function trailingOutcome(response: unknown): SubmitOutcome | undefined {
  const parsed = Answer.safeParse(response);
  if (!parsed.success) return undefined;
  const { data } = parsed.data;
  return 'oid' in data
    ? { status: 'open', venueOrderId: String(data.oid) }
    : { status: 'rejected', reason: data.error.slice(0, 300) };
}

const BEST = /\bbest (\d+(?:\.\d+)?)/iu;

/**
 * Where it is now: `triggerPx` moves with it, and the best price is only written in its condition
 * ("Activation immediate, retracement 1%, best 44933"). Until it has one it does not follow yet.
 */
export function trailOf(order: RawOpenOrder): TrailView | undefined {
  if (!isTrailing(order)) return undefined;
  const best = BEST.exec(order.triggerCondition ?? '')?.[1];
  return best === undefined ? { level: null, best: null } : { level: order.triggerPx ?? null, best: decimal(best) };
}

type MarketOf = (coin: string) => AssetId | undefined;

export class TrailingLookup {
  readonly #api: HyperliquidApi;
  readonly #marketOf: MarketOf;

  constructor(api: HyperliquidApi, marketOf: MarketOf) {
    this.#api = api;
    this.#marketOf = marketOf;
  }

  /** The venue's id of one sent without an answer: the only one like it placed since; null when there is none. */
  async idOf(user: string, order: OrderToFind, windowMs: number): Promise<string | null> {
    const from = (order.sendBy?.getTime() ?? Date.now()) - windowMs - CLOCK_SLACK_MS;
    const { market, side, size } = order.intent;
    const isLike = (raw: RawOpenOrder): boolean =>
      isTrailing(raw) &&
      raw.timestamp >= from &&
      this.#marketOf(raw.coin) === market &&
      sideOf(raw.side) === side &&
      compareDecimals(raw.origSz, size) === 0;
    const open = (await this.#api.openOrders(user)).find(isLike);
    const found = open ?? (await this.#api.pastOrders(user)).map((past) => past.order).find(isLike);
    return found === undefined ? null : String(found.oid);
  }

  /**
   * One that fired, with the market order it left where that has an id of its own: the venue does
   * not say whether it does, and a trade nobody knows would look like someone else's.
   */
  async fired(user: string, view: VenueOrderView): Promise<VenueOrderView> {
    const past = await this.#api.pastOrders(user);
    const own = past.filter((p) => String(p.order.oid) === view.venueOrderId);
    const [stop] = own;
    // Listed once per state it went through.
    const at = Math.min(...own.filter((p) => FIRED.has(p.status)).map((p) => p.statusTimestamp));
    const left = stop && past.find((p) => this.#tookPlaceOf(p, stop, at));
    return left ? { ...view, successorId: String(left.order.oid) } : view;
  }

  #tookPlaceOf({ order }: RawPastOrder, stop: RawPastOrder, at: number): boolean {
    const { coin, side, oid } = stop.order;
    return (
      order.oid !== oid &&
      order.coin === coin &&
      order.side === side &&
      order.reduceOnly === true &&
      !order.cloid &&
      !isTrailing(order) &&
      Math.abs(order.timestamp - at) <= TAKES_PLACE_WITHIN_MS
    );
  }
}
