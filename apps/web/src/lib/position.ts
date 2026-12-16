import type { TradeOrderView, VenuePositionView } from '@defigents/api-contract';
import { groupOrders, isLive, liquidationDistance } from './trade.ts';

/**
 * An open position as a perp DEX shows it (Agents 3-10): its gain on the margin, how far it is from
 * liquidation, the exits that go with it and what each would give, and who opened it. Figures to
 * read, not to sign: the venue and the engine work on exact values.
 */

/** An exit of the position: a take profit, a stop, or a close the engine keeps. */
export interface LinkedExit {
  id: string;
  kind: 'take-profit' | 'stop' | 'trailing' | 'breakeven' | 'time-exit';
  /** The price it fires at now; null for a close at a time or a stop the engine has not placed yet. */
  price: string | null;
  /** Coins it closes. */
  size: string;
  /** What it would give at its price, in USDC; null without a price or an entry. */
  pnl: number | null;
  /** When a close at a time fires. */
  closeAt: string | null;
}

export interface PositionFigures {
  /** The gain on the margin put in, in percent; null without entry or leverage. */
  roePercent: number | null;
  /** Distance to liquidation, in percent of the mark. */
  liquidationDistance: number | null;
  exits: LinkedExit[];
  /** Who opened it, as far as DeFiGents knows: null when it was not opened from here. */
  openedBy: TradeOrderView['origin'] | null;
}

function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

/** The gain of `size` coins closed at `price`, for a position entered at `entry`. */
export function pnlAt(
  side: VenuePositionView['side'],
  entry: string | null,
  price: string,
  size: string,
): number | null {
  if (entry === null) return null;
  const move = Number(price) - Number(entry);
  return finite((side === 'long' ? move : -move) * Number(size));
}

/** Unrealized PnL over the margin at entry (entry × size ÷ leverage), as Hyperliquid's ROE. */
export function roePercent(position: VenuePositionView): number | null {
  if (position.entryPrice === null || position.leverage === null) return null;
  const margin = (Number(position.entryPrice) * Number(position.size)) / Number(position.leverage);
  if (!Number.isFinite(margin) || margin <= 0) return null;
  return finite((Number(position.unrealizedPnl) / margin) * 100);
}

const EXIT_KINDS: ReadonlySet<TradeOrderView['type']> = new Set([
  'take-profit',
  'stop',
  'trailing',
  'breakeven',
  'time-exit',
]);

function exitPrice(order: TradeOrderView): string | null {
  if (order.type === 'take-profit' || order.type === 'stop') return order.triggerPrice;
  return order.currentStop;
}

/** The live exits of the position's market, take profits first then stops, nearest price first. */
export function linkedExits(position: VenuePositionView, orders: readonly TradeOrderView[]): LinkedExit[] {
  const { rows } = groupOrders(orders);
  const exits = rows
    .filter((o) => o.market === position.market && isLive(o) && o.reduceOnly && EXIT_KINDS.has(o.type))
    .map((o): LinkedExit => {
      const price = exitPrice(o);
      return {
        id: o.id,
        kind: o.type as LinkedExit['kind'],
        price,
        size: o.size,
        pnl: price === null ? null : pnlAt(position.side, position.entryPrice, price, o.size),
        closeAt: o.closeAt,
      };
    });
  const rank = (exit: LinkedExit): number => (exit.kind === 'take-profit' ? 0 : 1);
  const distance = (exit: LinkedExit): number =>
    exit.price === null || position.entryPrice === null
      ? Number.POSITIVE_INFINITY
      : Math.abs(Number(exit.price) - Number(position.entryPrice));
  return exits.toSorted((a, b) => rank(a) - rank(b) || distance(a) - distance(b));
}

/** Who opened the position: the latest entry filled on its market (orders come newest first). */
export function openedBy(
  position: VenuePositionView,
  orders: readonly TradeOrderView[],
): TradeOrderView['origin'] | null {
  const entry = orders.find(
    (o) =>
      o.market === position.market &&
      !o.reduceOnly &&
      (o.status === 'filled' || o.status === 'partially_filled') &&
      (o.side === 'buy') === (position.side === 'long'),
  );
  return entry?.origin ?? null;
}

export function positionFigures(
  position: VenuePositionView,
  mark: string | null,
  orders: readonly TradeOrderView[],
): PositionFigures {
  return {
    roePercent: roePercent(position),
    liquidationDistance: liquidationDistance(position, mark),
    exits: linkedExits(position, orders),
    openedBy: openedBy(position, orders),
  };
}

/** The unrealized PnL of all positions, in USDC. */
export function totalPnl(positions: readonly VenuePositionView[]): number {
  return positions.reduce((sum, p) => sum + Number(p.unrealizedPnl), 0);
}
