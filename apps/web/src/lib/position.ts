import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { isPositive } from './decimal-text.ts';
import type { ExitFrame } from './exit-draft.ts';
import { venueOfMarket } from './venues.ts';
import { groupOrders, isLive, isMovable, liquidationDistance, waitedEntry, waitingPrice } from './trade.ts';

/**
 * An open position as a perp DEX shows it (Agents 3-10): its gain on the margin, how far it is from
 * liquidation, the exits that go with it and what each would give, and who opened it. Figures to
 * read, not to sign: the venue and the engine work on exact values.
 */

/** An exit of the position: a take profit, a stop, a limit that closes, or a close the engine keeps. */
export interface LinkedExit {
  id: string;
  kind: 'take-profit' | 'limit' | 'stop' | 'trailing' | 'breakeven' | 'time-exit';
  /** The price it fires at now; null for a close at a time or a stop the engine has not placed yet. */
  price: string | null;
  /** Coins it closes when its turn comes: the ones before it have closed theirs. */
  size: string;
  /** The same, in percent of the position. */
  share: number;
  /** The ones before it already close everything: it has nothing left to do. */
  idle: boolean;
  /** Set for all of the position, where that covers what is added to it later (`PerpVenue.exitsGrow`). */
  grows: boolean;
  /** What it would give at its price, in USDC; null without a price or an entry. */
  pnl: number | null;
  /** When a close at a time fires. */
  closeAt: string | null;
  /** On its way to this price from another one. */
  moving: boolean;
  /** Its price can be changed from here. */
  movable: boolean;
}

/**
 * What the position risks and aims for, counted from its entry: what its stops would lose, what its
 * take profits would gain, and the second over the first.
 */
export interface RiskReward {
  /** Gain or loss in USDC when the stops close their part; null without a stop. A gain = profit locked in. */
  stopPnl: number | null;
  /** The share of the position the stops close, in percent. */
  stopShare: number;
  /** Gain in USDC when every take profit fires; null without one. */
  targetPnl: number | null;
  /** The share of the position the take profits close, in percent. */
  targetShare: number;
  /** Dollars aimed for per dollar at risk; null without both, with a part without a stop, or when the stops lose nothing. */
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

type ExitKind = LinkedExit['kind'];

const TARGETS: ReadonlySet<string> = new Set<ExitKind>(['take-profit', 'limit']);
const STOPS: ReadonlySet<string> = new Set<ExitKind>(['stop', 'trailing', 'breakeven']);

function isExitKind(type: TradeOrderView['type']): type is ExitKind {
  return TARGETS.has(type) || STOPS.has(type) || type === 'time-exit';
}

/** Closes part of this position when its moment comes: not one taken off, nor one that waits for another entry. */
function closesNow(position: VenuePositionView, orders: readonly TradeOrderView[]): (o: TradeOrderView) => boolean {
  return (o) =>
    o.market === position.market &&
    o.reduceOnly &&
    isLive(o) &&
    !o.cancelRequested &&
    waitedEntry(o, orders) === undefined;
}

const priceOf = (order: TradeOrderView): string | null => waitingPrice(order) ?? order.currentStop;

/** Under this share of the position nothing is left: what is over is only rounding. */
const NOTHING_LEFT = 1e-9;

/** Those the engine places when their moment comes. */
const LATER: ReadonlySet<string> = new Set<ExitKind>(['breakeven', 'time-exit']);
/** An exit set for this much of a position was for all of it: the rest is rounding. */
const ALL_OF_IT = 0.995;

/**
 * Whether the venue closes the whole position with this exit, however much was added since: it was for
 * all there was when it was set. What there was is counted back from the orders filled later. A stop or
 * a close the engine places later is never one: it goes with the size it was asked with.
 */
function isForAll(position: VenuePositionView, exit: TradeOrderView, orders: readonly TradeOrderView[]): boolean {
  if (venueOfMarket(position.market)?.exitsGrow !== true || LATER.has(exit.type)) return false;
  const later = orders.filter((o) => o.market === position.market && o.createdAt > exit.createdAt);
  const since = later.reduce((sum, o) => sum + (o.reduceOnly ? -Number(o.filled) : Number(o.filled)), 0);
  return Number(exit.size) >= (Number(position.size) - since) * ALL_OF_IT;
}

/**
 * The exits in the order they come, each with what it closes at its turn: they only reduce, so none
 * closes more than the ones before it leave.
 */
function inTurn(
  position: VenuePositionView,
  exits: readonly (TradeOrderView & { type: ExitKind })[],
  orders: readonly TradeOrderView[],
): LinkedExit[] {
  const whole = Number(position.size);
  let left = whole;
  return exits.map((o): LinkedExit => {
    const price = priceOf(o);
    const idle = price !== null && left <= whole * NOTHING_LEFT;
    const grows = isForAll(position, o, orders);
    const asked = grows ? whole : Number(o.size) - Number(o.filled);
    const part = Math.min(asked, idle ? whole : left);
    if (price !== null && !idle) left -= part;
    const size = String(Number(part.toPrecision(12)));
    return {
      id: o.id,
      kind: o.type,
      price,
      size,
      share: Math.round((part / whole) * 100),
      idle,
      grows,
      pnl: price === null ? null : pnlAt(position.side, position.entryPrice, price, size),
      closeAt: o.closeAt,
      moving: o.replaces !== null && o.status !== 'open' && o.status !== 'partially_filled',
      movable: isMovable(o, orders),
    };
  });
}

/** The live exits of the position: take profits, then stops, then closes at a time, first to come first. */
export function linkedExits(position: VenuePositionView, orders: readonly TradeOrderView[]): LinkedExit[] {
  const exits = groupOrders(orders)
    .rows.filter(closesNow(position, orders))
    .flatMap((o) => (isExitKind(o.type) ? [{ ...o, type: o.type }] : []));
  const long = position.side === 'long';
  const pick = (kinds: ReadonlySet<string>, lowestFirst: boolean): LinkedExit[] => {
    const chosen = exits.filter((o) => kinds.has(o.type));
    const priced = chosen.filter((o) => priceOf(o) !== null);
    const up = priced.toSorted((a, b) => Number(priceOf(a)) - Number(priceOf(b)));
    const unpriced = chosen.filter((o) => priceOf(o) === null);
    return inTurn(position, [...(lowestFirst ? up : up.toReversed()), ...unpriced], orders);
  };
  return [...pick(TARGETS, long), ...pick(STOPS, !long), ...pick(new Set(['time-exit']), true)];
}

/** The exits of a position by what they are for, each list first to come first. */
export interface ExitSides {
  readonly stops: readonly LinkedExit[];
  readonly targets: readonly LinkedExit[];
  /** Closes at a time, whatever the price. */
  readonly timed: readonly LinkedExit[];
}

export function exitSides(exits: readonly LinkedExit[]): ExitSides {
  return {
    stops: exits.filter((e) => STOPS.has(e.kind)),
    targets: exits.filter((e) => TARGETS.has(e.kind)),
    timed: exits.filter((e) => e.kind === 'time-exit'),
  };
}

/** What some exits give together, null without any, and the share of the position they close. */
interface Closed {
  pnl: number | null;
  share: number;
}

function together(position: VenuePositionView, exits: readonly LinkedExit[], kinds: ReadonlySet<string>): Closed {
  const counted = exits.filter((e) => kinds.has(e.kind) && e.price !== null && !e.idle);
  if (counted.length === 0) return { pnl: null, share: 0 };
  const coins = counted.reduce((sum, e) => sum + Number(e.size), 0);
  return {
    pnl: counted.reduce((sum, e) => sum + (e.pnl ?? 0), 0),
    share: Math.min(100, Math.round((coins / Number(position.size)) * 100)),
  };
}

/** The shares of the position the exits set now close: by its take profits, and by its stops. */
export function closedShares(
  position: VenuePositionView,
  exits: readonly LinkedExit[],
): { target: number; stop: number } {
  return { target: together(position, exits, TARGETS).share, stop: together(position, exits, STOPS).share };
}

/** Whether one of the take profits, or of the stops, also closes what is added to the position. */
export function growing(exits: readonly LinkedExit[]): { target: boolean; stop: boolean } {
  const some = (kinds: ReadonlySet<string>): boolean => exits.some((e) => e.grows && !e.idle && kinds.has(e.kind));
  return { target: some(TARGETS), stop: some(STOPS) };
}

/** Risk and reward of the position as it is now. */
export function riskReward(position: VenuePositionView, exits: readonly LinkedExit[]): RiskReward | null {
  if (position.entryPrice === null) return null;
  return weigh(together(position, exits, STOPS), together(position, exits, TARGETS));
}

/** What the stops lose against what the take profits gain; null without either. */
export function weigh(stops: Closed, targets: Closed): RiskReward | null {
  if (stops.pnl === null && targets.pnl === null) return null;
  const risk = stops.share < 100 ? 0 : -(stops.pnl ?? 0);
  const reward = targets.pnl ?? 0;
  return {
    stopPnl: stops.pnl,
    stopShare: stops.share,
    targetPnl: targets.pnl,
    targetShare: targets.share,
    ratio: risk > 0 && reward > 0 ? reward / risk : null,
  };
}

/** What new exits of the position are measured against: its entry, and the price now. Null without a price. */
export function positionFrame(position: VenuePositionView, market: VenueMarketView | undefined): ExitFrame | null {
  const now = Number(market?.mark ?? 0);
  if (market === undefined || !isPositive(now)) return null;
  return {
    long: position.side === 'long',
    from: position.entryPrice === null ? now : Number(position.entryPrice),
    now,
    size: Number(position.size),
    rule: market.price,
    minNotional: Number(market.minNotional),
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
