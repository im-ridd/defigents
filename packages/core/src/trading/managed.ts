import { decimal, type DecimalString } from '../decimal.ts';
import { addDecimals, compareDecimals, negateDecimal, subtractDecimals, sumDecimals } from '../decimal-math.ts';
import type { AssetId } from '../ids/caip.ts';
import { roundPrice, roundSize, type Instrument, type OrderSide } from './instrument.ts';
import {
  isFinalStatus,
  type NativeTrailing,
  type Order,
  type OrderIntent,
  type OrderType,
  type TrailDistance,
} from './order.ts';
import { shiftedByBps } from './risk.ts';
import type { TrailView } from './venue.ts';

/**
 * Exits the engine manages itself (Agents 3-7a, ADR 0042): a trailing stop, a stop moved to
 * break-even after a gain, a close at a set time. Each works through a real order on the venue (its
 * carrier: a stop, or a market close) that the engine places and replaces. A new stop goes on before
 * the old one is cancelled, so if our server stops the last stop placed is still there. Where the
 * venue has a trailing stop of its own (ADR 0058), the user's trailing is that one: placed once, it
 * moves by itself, and the engine goes back to its own stop only if it goes away. Pure: the engine
 * gives the position, the mark and the carrier, this says what to do.
 */

/** What the engine remembers of a managed exit between rounds (`trade_orders.engine_state`). */
export interface ManagedState {
  /** Best mark since the trailing started: the highest for a long, the lowest for a short. */
  readonly best: DecimalString | null;
  /** Trigger price of the last stop placed; where the venue moves it, the level it is at. */
  readonly stop: DecimalString | null;
  /** When the last carrier was placed. */
  readonly placedAt: Date | null;
  /** Carriers placed again after one went away without closing the position. */
  readonly retries: number;
  /**
   * A trailing distance set after the order was written (Agents 4-7: a bot's trailing in multiples of
   * the ATR, again at each candle): it replaces the order's own. What the order asks never changes.
   */
  readonly distance?: TrailDistance | undefined;
  /**
   * Who moves the trailing stop: the venue, or the engine again after the venue's went away. Absent
   * until the first one is placed, and where the engine always does.
   */
  readonly keeper?: 'venue' | 'engine' | undefined;
}

export const NEW_MANAGED_STATE: ManagedState = { best: null, stop: null, placedAt: null, retries: 0 };

export interface ManagedOptions {
  /** A trailing stop moves only by at least this much (basis points of its price)... */
  readonly minMoveBps: number;
  /** ...and at most this often: each move costs two actions of the venue's budget per address. */
  readonly minMoveIntervalMs: number;
  /** How far past its trigger a stop may fill (it turns into a market order). */
  readonly triggerSlippageBps: number;
  /** How far from the mark a time exit's close may fill. */
  readonly closeSlippageBps: number;
  /** A carrier gone without closing the position is placed again after this... */
  readonly retryAfterMs: number;
  /** ...this many times at most; then the exit gives up and says why. */
  readonly maxRetries: number;
  /** A mark older than this moves nothing and closes nothing. */
  readonly maxMarkAgeMs: number;
  /** The venue's own trailing stop; null where the engine moves one (`VenueFeatures.trailing`). */
  readonly trailing: NativeTrailing | null;
}

export const DEFAULT_MANAGED_OPTIONS: ManagedOptions = {
  minMoveBps: 20,
  minMoveIntervalMs: 30_000,
  triggerSlippageBps: 500,
  closeSlippageBps: 100,
  retryAfterMs: 30_000,
  maxRetries: 3,
  maxMarkAgeMs: 15_000,
  trailing: null,
};

/** Break-even is moved past the entry by this much by default: about a taker fee in and out. */
export const BREAKEVEN_OFFSET_BPS = 10;

export interface ManagedContext {
  readonly now: Date;
  readonly instrument: Instrument;
  readonly mark: { readonly price: DecimalString; readonly at: Date } | null;
  /** Signed size held in the market, as the venue last said. */
  readonly position: DecimalString;
  /** The venue's average entry price of the position. */
  readonly entryPrice: DecimalString | null;
  /** The exit's size less what its carriers already closed. */
  readonly remaining: DecimalString;
  /** The carrier on the venue now, if any. */
  readonly carrier: {
    readonly id: string;
    readonly triggerPrice: DecimalString | null;
    /** For a trailing stop the venue moves: the distance it was given, and where it last said it is. */
    readonly trailing?: { readonly distance: TrailDistance; readonly told?: TrailView | undefined } | undefined;
  } | null;
}

export type ManagedStep =
  | { readonly kind: 'wait'; readonly state: ManagedState }
  /** Place this carrier, then cancel the one it `replaces`. */
  | {
      readonly kind: 'place';
      readonly state: ManagedState;
      readonly intent: OrderIntent;
      readonly replaces: string | null;
    }
  | { readonly kind: 'give-up'; readonly reason: string };

const ZERO = decimal('0');

type ManagedType = Extract<OrderType, { kind: 'trailing' | 'breakeven' | 'time-exit' }>;

/** The exits the engine manages itself. */
export function isManagedType(type: OrderType): type is ManagedType {
  return type.kind === 'trailing' || type.kind === 'breakeven' || type.kind === 'time-exit';
}

/** A sell closes a long: its good direction is up. A buy closes a short: down. */
function closesLong(side: OrderSide): boolean {
  return side === 'sell';
}

/** The price is at or past the level, in the position's good direction. */
function reached(price: DecimalString, level: DecimalString, long: boolean): boolean {
  const order = compareDecimals(price, level);
  return long ? order >= 0 : order <= 0;
}

function freshMark(ctx: ManagedContext, options: ManagedOptions): DecimalString | null {
  const { mark } = ctx;
  if (mark === null || ctx.now.getTime() - mark.at.getTime() > options.maxMarkAgeMs) return null;
  return mark.price;
}

/** What the carrier may close: the exit's remaining size, never more than held on that side. */
function carrierSize(side: OrderSide, ctx: ManagedContext): DecimalString | null {
  const held = compareDecimals(ctx.position, ZERO);
  if (held === 0 || held > 0 !== closesLong(side)) return null;
  const open = held > 0 ? ctx.position : negateDecimal(ctx.position);
  const wanted = compareDecimals(ctx.remaining, open) < 0 ? ctx.remaining : open;
  const size = roundSize(ctx.instrument, wanted);
  return compareDecimals(size, ZERO) > 0 ? size : null;
}

function stopIntent(
  exit: OrderIntent,
  instrument: Instrument,
  stop: DecimalString,
  size: DecimalString,
  options: ManagedOptions,
): OrderIntent {
  const worst = shiftedByBps(stop, options.triggerSlippageBps, closesLong(exit.side) ? -1 : 1);
  return {
    ...exit,
    size,
    reduceOnly: true,
    type: {
      kind: 'trigger',
      trigger: 'stop',
      triggerPrice: stop,
      worstPrice: roundPrice(instrument, worst, exit.side),
    },
  };
}

const wait = (state: ManagedState): ManagedStep => ({ kind: 'wait', state });

/**
 * With no carrier on the venue: the first one, or one again after the last went away without
 * closing the position (refused, cancelled by hand), a few times at most.
 */
function placeAgain(
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions,
  intent: OrderIntent,
  fields: Partial<ManagedState>,
): ManagedStep {
  let retries = state.retries;
  if (state.placedAt !== null) {
    if (ctx.now.getTime() - state.placedAt.getTime() < options.retryAfterMs) return wait(state);
    if (retries >= options.maxRetries) return { kind: 'give-up', reason: 'its stop or close kept going away' };
    retries += 1;
  }
  return { kind: 'place', state: { ...state, ...fields, placedAt: ctx.now, retries }, intent, replaces: null };
}

/**
 * Whether a trailing stop goes from `from` to `to`: only in the position's favour, and by `minMoveBps`
 * at least. The bots' simulator follows the same rule, so paper and live do not drift apart.
 */
export function stopMoves(from: DecimalString, to: DecimalString, side: OrderSide, minMoveBps: number): boolean {
  const long = closesLong(side);
  return reached(to, shiftedByBps(from, minMoveBps, long ? 1 : -1), long);
}

/** A stop at `stop`: placed when there is none, moved (if `movable`) when it gained enough. */
function placeStop(
  exit: OrderIntent,
  state: ManagedState,
  stop: DecimalString,
  ctx: ManagedContext,
  options: ManagedOptions,
  movable: boolean,
): ManagedStep {
  const size = carrierSize(exit.side, ctx);
  if (size === null) return wait(state);
  const intent = stopIntent(exit, ctx.instrument, stop, size, options);
  const { carrier } = ctx;
  if (carrier === null) return placeAgain(state, ctx, options, intent, { stop });
  if (!movable || carrier.triggerPrice === null) return wait(state);
  if (!stopMoves(carrier.triggerPrice, stop, exit.side, options.minMoveBps)) return wait(state);
  if (state.placedAt !== null && ctx.now.getTime() - state.placedAt.getTime() < options.minMoveIntervalMs) {
    return wait(state);
  }
  return { kind: 'place', state: { ...state, stop, placedAt: ctx.now }, intent, replaces: carrier.id };
}

/** The stop a distance behind the best price, rounded to the venue's rule; null when it would be ≤ 0. */
export function trailStop(
  instrument: Instrument,
  best: DecimalString,
  distance: TrailDistance,
  side: OrderSide,
): DecimalString | null {
  const long = closesLong(side);
  let raw: DecimalString;
  if (distance.unit === 'bps') raw = shiftedByBps(best, distance.value, long ? -1 : 1);
  else raw = long ? subtractDecimals(best, distance.value) : addDecimals(best, distance.value);
  if (compareDecimals(raw, ZERO) <= 0) return null;
  return roundPrice(instrument, raw, side);
}

type TrailingType = Extract<OrderType, { kind: 'trailing' }>;

/** The state with the best price so far; `best` stays null until the activation price is reached. */
function withBest(state: ManagedState, type: TrailingType, mark: DecimalString, long: boolean): ManagedState {
  const activation = type.activationPrice;
  if (state.best === null && activation !== null && !reached(mark, activation, long)) return state;
  return state.best !== null && !reached(mark, state.best, long) ? state : { ...state, best: mark };
}

/**
 * What the venue's trailing stop is asked: the distance as the venue takes it, an amount in whole
 * ticks where it knows no shares (measured where it starts), and the activation price while the
 * mark is short of it. Null when the distance is less than a tick or more than the price.
 */
function nativeTrailing(
  exit: OrderIntent,
  type: TrailingType,
  ctx: ManagedContext,
  mark: DecimalString,
  { share }: NativeTrailing,
): TrailingType | null {
  const waits = type.activationPrice !== null && !reached(mark, type.activationPrice, closesLong(exit.side));
  const activationPrice = waits ? type.activationPrice : null;
  if (type.distance.unit === 'bps' && share) return { ...type, activationPrice };
  const from = activationPrice ?? mark;
  const stop = trailStop(ctx.instrument, from, type.distance, exit.side);
  if (stop === null) return null;
  const value = closesLong(exit.side) ? subtractDecimals(from, stop) : subtractDecimals(stop, from);
  if (compareDecimals(value, ZERO) <= 0) return null;
  return { kind: 'trailing', distance: { unit: 'price', value }, activationPrice };
}

/** The venue's trailing stop is there: only where it is now is kept, for the user and the watch. */
function followVenue(
  exit: OrderIntent,
  type: TrailingType,
  state: ManagedState,
  ctx: ManagedContext,
  mark: DecimalString | null,
  { distance, told }: NonNullable<NonNullable<ManagedContext['carrier']>['trailing']>,
): ManagedStep {
  const long = closesLong(exit.side);
  const seen = mark === null ? state : withBest(state, type, mark, long);
  const toldBest = told?.best ?? null;
  const best = toldBest !== null && (seen.best === null || reached(toldBest, seen.best, long)) ? toldBest : seen.best;
  const reckoned = best === null ? null : trailStop(ctx.instrument, best, distance, exit.side);
  // The venue tells it once in a while: past the best price it told, the level is reckoned.
  const stop = best === toldBest ? (told?.level ?? reckoned) : reckoned;
  return wait(best === state.best && stop === state.stop ? state : { ...state, best, stop });
}

/** No stop is on the venue and the price is already past where it would be: the position closes now. */
function isPast(mark: DecimalString, stop: DecimalString, long: boolean): boolean {
  return reached(mark, stop, !long);
}

/** The engine's own trailing: a stop on the venue, moved after the best price. */
function ownTrailingStep(
  exit: OrderIntent,
  type: TrailingType,
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions,
  mark: DecimalString,
): ManagedStep {
  const long = closesLong(exit.side);
  const next = withBest(state, type, mark, long);
  if (next.best === null) return wait(next);
  const stop = trailStop(ctx.instrument, next.best, state.distance ?? type.distance, exit.side);
  if (stop === null) return wait(next);
  if (ctx.carrier === null && isPast(mark, stop, long)) return closeStep(exit, next, ctx, options, mark, { stop });
  return placeStop(exit, next, stop, ctx, options, true);
}

/** The venue's trailing stop, placed for the first time; null when it cannot be asked for one. */
function placeNative(
  exit: OrderIntent,
  type: TrailingType,
  state: ManagedState,
  ctx: ManagedContext,
  mark: DecimalString,
  trailing: NativeTrailing,
): ManagedStep | null {
  const size = carrierSize(exit.side, ctx);
  if (size === null) return wait(state);
  const asked = nativeTrailing(exit, type, ctx, mark, trailing);
  if (asked === null) return null;
  const seen = withBest(state, type, mark, closesLong(exit.side));
  const stop = seen.best === null ? null : trailStop(ctx.instrument, seen.best, asked.distance, exit.side);
  return {
    kind: 'place',
    state: { ...seen, stop, placedAt: ctx.now, keeper: 'venue' },
    intent: { ...exit, size, reduceOnly: true, type: asked },
    replaces: null,
  };
}

function trailingStep(
  exit: OrderIntent,
  type: TrailingType,
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions,
): ManagedStep {
  const mark = freshMark(ctx, options);
  const { carrier } = ctx;
  if (carrier?.trailing !== undefined) return followVenue(exit, type, state, ctx, mark, carrier.trailing);
  if (mark === null) return wait(state);
  // The venue's went away without closing the position: refused, or cancelled there. Ours goes on at once.
  const own: ManagedState = state.keeper === 'venue' ? { ...state, keeper: 'engine', placedAt: null } : state;
  // A bot changes its distance as it goes, and its trials follow the engine's rule.
  const { trailing } = options;
  const isNew = carrier === null && own.keeper === undefined && own.placedAt === null && own.distance === undefined;
  const native =
    trailing !== null && isNew && exit.bot === null ? placeNative(exit, type, own, ctx, mark, trailing) : null;
  return native ?? ownTrailingStep(exit, type, own, ctx, options, mark);
}

/** The stop at the entry, past it by the offset for the fees. */
export function breakevenStop(
  instrument: Instrument,
  entry: DecimalString,
  offsetBps: number,
  side: OrderSide,
): DecimalString {
  return roundPrice(instrument, shiftedByBps(entry, offsetBps, closesLong(side) ? 1 : -1), side);
}

function breakevenStep(
  exit: OrderIntent,
  type: Extract<OrderType, { kind: 'breakeven' }>,
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions,
): ManagedStep {
  if (state.stop !== null) return placeStop(exit, state, state.stop, ctx, options, false);
  const mark = freshMark(ctx, options);
  if (mark === null || ctx.entryPrice === null) return wait(state);
  const long = closesLong(exit.side);
  const target = shiftedByBps(ctx.entryPrice, type.afterGainBps, long ? 1 : -1);
  if (!reached(mark, target, long)) return wait(state);
  const stop = breakevenStop(ctx.instrument, ctx.entryPrice, type.offsetBps, exit.side);
  return placeStop(exit, state, stop, ctx, options, false);
}

function timeExitStep(
  exit: OrderIntent,
  type: Extract<OrderType, { kind: 'time-exit' }>,
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions,
): ManagedStep {
  if (ctx.now.getTime() < type.at.getTime() || ctx.carrier !== null) return wait(state);
  const mark = freshMark(ctx, options);
  return mark === null ? wait(state) : closeStep(exit, state, ctx, options, mark, {});
}

/** Closes at market what the exit has left. */
function closeStep(
  exit: OrderIntent,
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions,
  mark: DecimalString,
  fields: Partial<ManagedState>,
): ManagedStep {
  const size = carrierSize(exit.side, ctx);
  if (size === null) return wait(state);
  const worst = shiftedByBps(mark, options.closeSlippageBps, closesLong(exit.side) ? -1 : 1);
  const intent: OrderIntent = {
    ...exit,
    size,
    reduceOnly: true,
    type: { kind: 'market', worstPrice: roundPrice(ctx.instrument, worst, exit.side) },
  };
  return placeAgain(state, ctx, options, intent, fields);
}

/** What a managed exit does this round. */
export function manageExit(
  exit: OrderIntent,
  state: ManagedState,
  ctx: ManagedContext,
  options: ManagedOptions = DEFAULT_MANAGED_OPTIONS,
): ManagedStep {
  const { type } = exit;
  switch (type.kind) {
    case 'trailing':
      return trailingStep(exit, type, state, ctx, options);
    case 'breakeven':
      return breakevenStep(exit, type, state, ctx, options);
    case 'time-exit':
      return timeExitStep(exit, type, state, ctx, options);
    case 'limit':
    case 'market':
    case 'trigger':
    case 'twap':
      return { kind: 'give-up', reason: `${type.kind} is not an exit the engine manages` };
  }
}

/**
 * Whether an order that waits for another (`managed_by`) may go: a take profit step or a managed
 * exit waits for its entry to fill; a carrier, for its managed exit to be live.
 */
export type Dependency = 'wait' | 'ready' | 'gone';

export function dependencyOf(manager: Order | undefined): Dependency {
  if (manager === undefined) return 'gone';
  if (manager.execution === 'synthetic') {
    if (isFinalStatus(manager.status)) return 'gone';
    return manager.status === 'open' ? 'ready' : 'wait';
  }
  if (!isFinalStatus(manager.status)) return 'wait';
  return compareDecimals(manager.filled, ZERO) > 0 ? 'ready' : 'gone';
}

/** A managed exit after its carriers' fills: filled when they closed its whole size. */
export function withCarrierFills(exit: Order, carriers: readonly Order[], now: Date): Order {
  const total = sumDecimals(carriers.map((c) => c.filled));
  const filled = compareDecimals(total, exit.intent.size) > 0 ? exit.intent.size : total;
  if (compareDecimals(filled, exit.filled) === 0) return exit;
  const done = compareDecimals(filled, exit.intent.size) === 0;
  return { ...exit, filled, status: done ? 'filled' : exit.status, updatedAt: now };
}

/** An exit armed before a reconciliation, as the reconciliation found it. */
export interface ArmedExit {
  readonly id: string;
  readonly market: AssetId;
  readonly side: OrderSide;
}

/**
 * The armed exits left without a position to close (a one-cancels-the-other the engine does for any
 * venue): the position on their market is gone, or is now on the other side.
 */
export function orphanedExits(
  exits: readonly ArmedExit[],
  positions: readonly { readonly market: AssetId; readonly size: DecimalString }[],
): readonly string[] {
  return exits
    .filter((exit) => {
      const held = positions.find((p) => p.market === exit.market)?.size ?? ZERO;
      const sign = compareDecimals(held, ZERO);
      return sign === 0 || sign > 0 !== closesLong(exit.side);
    })
    .map((exit) => exit.id);
}
