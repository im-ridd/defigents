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

/**
 * What the position risks and aims for, counted from its entry: what its stop would lose, what its
 * take profits would gain, and the second over the first.
 */
export interface RiskReward {
  /** Gain or loss in USDC when the stop closes everything; null without a stop. A gain = profit locked in. */
  stopPnl: number | null;
  /** Gain in USDC when every take profit fires; null without one. */
  targetPnl: number | null;
  /** The share of the position the take profits close, in percent. */
  targetShare: number;
  /** Dollars aimed for per dollar at risk; null without both, or when the stop loses nothing. */
  ratio: number | null;
}

export interface PositionFigures {
  /** null without an entry price or any stop or take profit. */
  riskReward: RiskReward | null;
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

/** The share typed to close, whole percent from 1 to 100; null when it is not one. */
export function closeShare(typed: string): number | null {
  const text = typed.trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const percent = Number(text);
  return percent >= 1 && percent <= 100 ? percent : null;
}

/** About how many coins a share of a position is: the API rounds them to the venue's lot. */
export function partOf(size: string, percent: number): string {
  return percent === 100 ? size : String(Number(((Number(size) * percent) / 100).toPrecision(12)));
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

/** An exit only reduces: it never closes more than what is open. */
function closable(position: VenuePositionView, size: string): string {
  return Number(size) > Number(position.size) ? position.size : size;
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
        pnl: price === null ? null : pnlAt(position.side, position.entryPrice, price, closable(position, o.size)),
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

const STOPS: ReadonlySet<LinkedExit['kind']> = new Set(['stop', 'trailing', 'breakeven']);

/** The stop that fires first: the highest for a long, the lowest for a short. */
function firstStop(side: VenuePositionView['side'], exits: readonly LinkedExit[]): string | null {
  const prices = exits.flatMap((e) => (STOPS.has(e.kind) && e.price !== null ? [e.price] : []));
  const sorted = prices.toSorted((a, b) => (side === 'long' ? Number(b) - Number(a) : Number(a) - Number(b)));
  return sorted[0] ?? null;
}

/**
 * Risk and reward of the position as it is now. The exits only reduce it: after a part was closed
 * they may be larger than what is left, so the take profits count nearest first and only up to it.
 */
export function riskReward(position: VenuePositionView, exits: readonly LinkedExit[]): RiskReward | null {
  const size = Number(position.size);
  if (position.entryPrice === null || !Number.isFinite(size) || size <= 0) return null;
  const stop = firstStop(position.side, exits);
  const stopPnl = stop === null ? null : pnlAt(position.side, position.entryPrice, stop, position.size);
  let left = size;
  let targetPnl: number | null = null;
  for (const exit of exits) {
    if (exit.kind !== 'take-profit' || exit.price === null) continue;
    const part = Math.min(left, Number(exit.size));
    targetPnl = (targetPnl ?? 0) + (pnlAt(position.side, position.entryPrice, exit.price, String(part)) ?? 0);
    left -= part;
  }
  if (stopPnl === null && targetPnl === null) return null;
  const risk = -(stopPnl ?? 0);
  const reward = targetPnl ?? 0;
  return {
    stopPnl,
    targetPnl,
    targetShare: Math.round(((size - left) / size) * 100),
    ratio: risk > 0 && reward > 0 ? reward / risk : null,
  };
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
  const exits = linkedExits(position, orders);
  return {
    riskReward: riskReward(position, exits),
    roePercent: roePercent(position),
    liquidationDistance: liquidationDistance(position, mark),
    exits,
    openedBy: openedBy(position, orders),
  };
}

/** The unrealized PnL of all positions, in USDC. */
export function totalPnl(positions: readonly VenuePositionView[]): number {
  return positions.reduce((sum, p) => sum + Number(p.unrealizedPnl), 0);
}
