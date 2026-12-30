import type { TradeOrderView, VenueAccountResponse, VenuePositionView } from '@defigents/api-contract';
import { alertPercent } from './emergency.ts';
import { positionFigures, totalPnl, type LinkedExit } from './position.ts';
import { coinOf, isLive, isManaged, waitingPrice } from './trade.ts';
import type { PerpVenue } from './venues.ts';
import { perpValue } from './wallet-value.ts';

/**
 * What the managed wallets have open on every exchange, in one place (the Overview of Agents): each
 * position in a row, the entries that wait for their price, and the whole in a few figures. Estimates
 * to read: the exact ones are on each wallet's page.
 */

/** A wallet on an exchange. */
export interface PerpPlace {
  readonly wallet: { readonly id: string; readonly name: string };
  readonly venue: PerpVenue;
}

/** An account of a wallet on an exchange, as last read. */
export interface PerpRead extends PerpPlace {
  readonly account: VenueAccountResponse | undefined;
  /** Its last reading failed. */
  readonly failed: boolean;
  /** Undefined while they are read. */
  readonly orders: readonly TradeOrderView[] | undefined;
}

export interface OpenRow extends PerpPlace {
  readonly key: string;
  readonly coin: string;
  readonly position: VenuePositionView;
  /** The price now, as its value implies it. */
  readonly mark: string | null;
  /** The gain on the margin put in, in percent. */
  readonly roePercent: number | null;
  /** Distance to liquidation in percent, and whether it is close enough for the usual alert. */
  readonly liquidation: { readonly distance: number; readonly near: boolean } | null;
  /** The prices its stop and its take profit wait for; undefined while its orders are read. */
  readonly exits: { readonly stop: ExitMark; readonly target: ExitMark } | undefined;
}

/** `none`: nothing set. A stop the engine has not placed yet has no price. */
export type ExitMark = 'none' | { readonly price: string | null };

/** An entry that waits for its price. */
export interface WaitingRow extends PerpPlace {
  readonly key: string;
  readonly coin: string;
  readonly order: TradeOrderView;
  readonly price: string;
}

export interface OpenTotals {
  /** Undefined while the first readings are on their way. */
  readonly known: { readonly pnl: number; readonly positions: number; readonly free: number } | undefined;
  /** The exchanges that could not be read, by name: what they hold is not counted. */
  readonly missing: readonly string[];
}

const STOPS: ReadonlySet<LinkedExit['kind']> = new Set(['stop', 'trailing', 'breakeven']);
const TARGETS: ReadonlySet<LinkedExit['kind']> = new Set(['take-profit', 'limit']);

/** The price now, which the account tells only as the value of the coins. */
function markOf({ value, size }: VenuePositionView): string | null {
  const mark = Number(value) / Number(size);
  return Number.isFinite(mark) && mark > 0 ? String(mark) : null;
}

/** The first of these exits to come. */
function firstOf(exits: readonly LinkedExit[], kinds: ReadonlySet<LinkedExit['kind']>): ExitMark {
  const first = exits.find((e) => kinds.has(e.kind) && !e.idle);
  return first === undefined ? 'none' : { price: first.price };
}

function rowOf({ wallet, venue, orders }: PerpRead, position: VenuePositionView): OpenRow {
  const mark = markOf(position);
  const { exits, liquidationDistance, roePercent } = positionFigures(position, mark, orders ?? []);
  return {
    key: `${wallet.id}|${venue.slug}|${position.market}|${position.side}`,
    wallet,
    venue,
    coin: coinOf(position.market),
    position,
    mark,
    roePercent,
    liquidation:
      liquidationDistance === null
        ? null
        : { distance: liquidationDistance, near: liquidationDistance < alertPercent(undefined, position) },
    exits: orders === undefined ? undefined : { stop: firstOf(exits, STOPS), target: firstOf(exits, TARGETS) },
  };
}

/** Where a position is on its way from the stop (0) to the target (100). */
export interface ExitTrack {
  readonly entry: number;
  readonly now: number;
  /** The price moved from the entry toward the target. */
  readonly ahead: boolean;
}

/** Null without both prices, or with a stop that is not before the target. */
export function exitTrack({ position, mark, exits }: Pick<OpenRow, 'position' | 'mark' | 'exits'>): ExitTrack | null {
  if (exits === undefined || exits.stop === 'none' || exits.target === 'none') return null;
  if (mark === null || exits.stop.price === null || exits.target.price === null) return null;
  if (position.entryPrice === null) return null;
  const stop = Number(exits.stop.price);
  const way = Number(exits.target.price) - stop;
  if (position.side === 'long' ? way <= 0 : way >= 0) return null;
  const at = (price: string): number => ((Number(price) - stop) / way) * 100;
  const inside = (percent: number): number => Math.min(100, Math.max(0, percent));
  const entry = at(position.entryPrice);
  const now = at(mark);
  return { entry: inside(entry), now: inside(now), ahead: now >= entry };
}

/** Every open position, the largest first. */
export function openRows(reads: readonly PerpRead[]): OpenRow[] {
  return reads
    .flatMap((read) => (read.account?.positions ?? []).map((p) => rowOf(read, p)))
    .toSorted((a, b) => Number(b.position.value) - Number(a.position.value));
}

/** The limit orders that would open a position at their price. */
export function waitingRows(reads: readonly PerpRead[]): WaitingRow[] {
  return reads.flatMap(({ wallet, venue, orders }) =>
    (orders ?? []).flatMap((order): WaitingRow[] => {
      const price = waitingPrice(order);
      if (order.reduceOnly || order.cancelRequested || isManaged(order) || !isLive(order) || price === null) return [];
      return [{ key: order.id, wallet, venue, coin: coinOf(order.market), order, price }];
    }),
  );
}

/** Worth asking for its orders, and for its positions again and again. */
export function isFunded(account: Pick<VenueAccountResponse, 'equity' | 'spotUsdc' | 'positions'>): boolean {
  return account.positions.length > 0 || perpValue(account) > 0;
}

export function openTotals(reads: readonly PerpRead[]): OpenTotals {
  const read = reads.flatMap(({ account }) => (account === undefined ? [] : [account]));
  const missing = [...new Set(reads.filter((r) => r.account === undefined && r.failed).map((r) => r.venue.name))];
  if (reads.some((r) => r.account === undefined && !r.failed)) return { known: undefined, missing };
  const positions = read.flatMap((a) => a.positions);
  return {
    known: {
      pnl: totalPnl(positions),
      positions: positions.length,
      free: read.reduce((sum, a) => sum + Number(a.withdrawable), 0),
    },
    missing,
  };
}
