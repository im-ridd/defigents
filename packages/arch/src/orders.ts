import type { OpenVenueOrder, OrderSide, VenueFillRecord } from '@defigents/core';
import { z } from 'zod';
import { marketOf, type MarketBook, type RawMarket } from './markets.ts';
import { coinPrice, coinsOf, usd, whole } from './units.ts';

/**
 * Orders and trades as Arch lists them (ADR 0060). An order is known by the number it was signed with
 * (its nonce) from the start, and by an id of the exchange only once it rests: one filled as it arrives
 * never gets one. A take profit and a stop signed with their entry have its number, until they are
 * placed; then the finished ones have an id alone, and are told by the moment their entry filled.
 */

const side = z.enum(['buy', 'sell']);
const time = z.number().int().nonnegative();
const Kind = z.object({
  type: z.string(),
  trigger_price: whole.optional(),
  above: z.boolean().optional(),
});

const Fields = z.object({
  market: z.number().int().nonnegative(),
  side,
  lots: whole,
  kind: Kind,
  limit_price: whole,
  reduce_only: z.boolean(),
});

export const RestingOrder = z.object({
  id: whole,
  order: Fields.extend({ nonce: whole }),
  remaining: whole,
  placed_at_ms: time,
  /** The entry an exit was signed with. */
  bracket: whole.nullish(),
  /** The take profit and the stop that wait for it to fill. */
  exits: z.array(Fields).nullish(),
});
export type RawRestingOrder = z.infer<typeof RestingOrder>;

export const PastOrders = z.array(
  Fields.extend({
    id: whole.nullable(),
    nonce: z.string().regex(/^\d+$/).nullish(),
    placed_at_ms: time,
    closed_at_ms: time.nullable(),
    filled: whole,
    state: z.string(),
  }),
);
export type RawPastOrder = z.infer<typeof PastOrders>[number];

export const Fills = z.array(
  z.object({
    id: whole,
    time_ms: time,
    market: z.number().int().nonnegative(),
    /** Negative for a sell. */
    lots: whole,
    price: whole,
    kind: z.string(),
    order_id: whole.nullable(),
    outcome: z.object({ closed_pnl: whole, fee: whole }),
  }),
);
export type RawFill = z.infer<typeof Fills>[number];

export const FundingPayments = z.array(
  z.object({ at_ms: time, market: z.number().int().nonnegative(), lots: whole, amount: whole, rate_ppb: whole }),
);
export type RawFunding = z.infer<typeof FundingPayments>[number];

/** The id of an order from its signature on; an exit signed with its entry adds which of the two it is. */
export const signedId = (nonce: bigint | number | string, exit?: 'tp' | 'sl'): string =>
  exit === undefined ? `n${String(nonce)}` : `n${String(nonce)}:${exit}`;

type ExitLike = Pick<z.infer<typeof Fields>, 'side' | 'kind'>;
/** A take profit sells above the price, or buys below it; a stop the other way round. */
const exitName = ({ side: closes, kind }: ExitLike): 'tp' | 'sl' =>
  (closes === 'sell') === (kind.above === true) ? 'tp' : 'sl';

const opposite = (of: OrderSide): OrderSide => (of === 'buy' ? 'sell' : 'buy');
const moment = ({ market, side: of }: { readonly market: number; readonly side: OrderSide }, at: number): string =>
  `${String(market)}:${of}:${String(at)}`;

/** What the exchange tells of its finished orders, to find whose a trade or an exit is. */
export class PastBook {
  readonly #byId: ReadonlyMap<bigint, RawPastOrder>;
  /** The orders with a number, by when they were placed and by when they traded. */
  readonly #placed = new Map<string, RawPastOrder>();
  readonly #traded = new Map<string, RawPastOrder>();

  constructor(rows: readonly RawPastOrder[], fills: readonly RawFill[]) {
    this.#byId = new Map(rows.flatMap((r) => (r.id === null ? [] : [[r.id, r] as const])));
    for (const row of rows) {
      if (!row.nonce) continue;
      this.#placed.set(moment(row, row.placed_at_ms), row);
      if (row.id === null) this.#traded.set(moment(row, row.placed_at_ms), row);
      if (row.filled > 0n && row.closed_at_ms !== null) this.#traded.set(moment(row, row.closed_at_ms), row);
    }
    for (const fill of fills) {
      const row = fill.order_id === null ? undefined : this.#byId.get(fill.order_id);
      if (row?.nonce) this.#traded.set(moment(row, fill.time_ms), row);
    }
  }

  /** The number a finished order was signed with; an exit's is its entry's, which filled as it was placed. */
  sentAs(row: RawPastOrder): string | undefined {
    if (row.nonce) return signedId(row.nonce);
    const entry = this.#traded.get(moment({ market: row.market, side: opposite(row.side) }, row.placed_at_ms));
    return entry?.nonce ? signedId(entry.nonce, exitName(row)) : undefined;
  }

  /** The order a trade is of: by its id, or, filled as it arrived, by the moment it was placed. */
  orderOf({ order_id: id, market, lots, time_ms: at }: RawFill): RawPastOrder | undefined {
    if (id !== null) return this.#byId.get(id);
    return this.#placed.get(moment({ market, side: lots < 0n ? 'sell' : 'buy' }, at));
  }
}

/** A market the exchange has just listed may be missing from the last reading. */
const listed = (book: MarketBook, market: number): RawMarket[] => {
  const found = book.get(market);
  return found ? [found] : [];
};

const triggerOrLimit = (order: z.infer<typeof Fields>): bigint => order.kind.trigger_price ?? order.limit_price;

/** An account's open orders, the exits that still wait for their entry among them. */
export function openOrdersOf(orders: readonly RawRestingOrder[], book: MarketBook): OpenVenueOrder[] {
  return orders.flatMap(({ id, order, remaining, placed_at_ms, bracket, exits }) =>
    listed(book, order.market).flatMap(({ symbol, lots_per_unit: perCoin }) => {
      const view = (
        of: z.infer<typeof Fields>,
        left: bigint,
        venueOrderId: string,
        sentAs: string,
      ): OpenVenueOrder => ({
        venueOrderId,
        sentAs,
        status: 'open',
        reason: null,
        market: marketOf(symbol),
        side: of.side,
        orderId: undefined,
        size: coinsOf(of.lots, perCoin),
        remaining: coinsOf(left, perCoin),
        price: coinPrice(triggerOrLimit(of), perCoin),
        reduceOnly: of.reduce_only,
        placedAt: new Date(placed_at_ms),
      });
      const placed = bracket === null || bracket === undefined ? undefined : exitName(order);
      return [
        view(order, remaining, String(id), signedId(order.nonce, placed)),
        ...(exits ?? []).map((exit) => {
          const waiting = signedId(order.nonce, exitName(exit));
          return view(exit, exit.lots, waiting, waiting);
        }),
      ];
    }),
  );
}

export function fillsOf(fills: readonly RawFill[], past: PastBook, book: MarketBook): VenueFillRecord[] {
  return fills.flatMap((fill) =>
    listed(book, fill.market).map(({ symbol, lots_per_unit: perCoin }) => {
      const liquidated = fill.kind === 'liquidation';
      const row = liquidated ? undefined : past.orderOf(fill);
      const sentAs = row && past.sentAs(row);
      const id = fill.order_id ?? row?.id ?? null;
      return {
        id: String(fill.id),
        market: marketOf(symbol),
        side: fill.lots < 0n ? 'sell' : 'buy',
        size: coinsOf(fill.lots < 0n ? -fill.lots : fill.lots, perCoin),
        price: coinPrice(fill.price, perCoin),
        fee: usd(fill.outcome.fee),
        at: new Date(fill.time_ms),
        orderId: undefined,
        sentAs,
        venueOrderId: id === null ? (sentAs ?? `fill:${String(fill.id)}`) : String(id),
        kind: liquidated ? 'liquidation' : 'trade',
        closedPnl: usd(fill.outcome.closed_pnl),
      };
    }),
  );
}
