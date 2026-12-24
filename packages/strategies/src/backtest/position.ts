import {
  breakevenStop,
  compareDecimals,
  decimal,
  DEFAULT_MANAGED_OPTIONS,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  shiftedByBps,
  stopMoves,
  subtractDecimals,
  addDecimals,
  trailStop,
  type DecimalString,
  type Instrument,
  type OrderSide,
  type Ticket,
  type TrailDistance,
} from '@defigents/core';
import type { PositionSide } from '../strategy/events.ts';
import { PLACES } from './costs.ts';
import type { BacktestCandle, Phase } from './history.ts';

/**
 * A simulated position and its exits (Agents 3-7a, as the ticket made them): the native stop, take
 * profits in steps, the trailing stop and the break-even the engine manages, the time exit. On
 * candles the order inside a candle is unknown, so the worst case holds: a stop or a liquidation
 * touched in a candle comes before any take profit, and a trailing or break-even stop moved by a
 * candle protects from the next one on.
 *
 * The trailing stop moves by the rule of the live one (`stopMoves`): only in favour, also when the
 * distance grows, and by the same least step. Live also waits 30 seconds between two moves: here it
 * does not.
 */

/**
 * What closed a position; `end` closes a backtest, `stopped` a bot that was stopped. Only a live bot
 * (Agents 4-7) closes by hand (`manual`), in a flatten or by the liquidation guard.
 */
export type ExitReason =
  | 'stop'
  | 'take-profit'
  | 'trailing'
  | 'breakeven'
  | 'time'
  | 'exit'
  | 'reverse'
  | 'liquidation'
  | 'end'
  | 'stopped'
  | 'manual'
  | 'flatten'
  | 'guard';

interface TakeProfitLeg {
  readonly price: DecimalString;
  readonly size: DecimalString;
}

interface TrailingExit {
  distance: TrailDistance;
  readonly activation: DecimalString | null;
  /** Best price since it started: the highest for a long, the lowest for a short. */
  best: DecimalString | null;
  /** Where the stop is now; missing before it starts, and in positions saved before 2026-12-24. */
  stop?: DecimalString | undefined;
}

interface BreakevenExit {
  readonly afterGainBps: number;
  readonly offsetBps: number;
  /** Set once the position gained enough. */
  stop: DecimalString | null;
}

export interface SimPosition {
  readonly side: PositionSide;
  readonly leverage: number;
  readonly entryPrice: DecimalString;
  readonly openedAt: number;
  readonly phase: Phase;
  readonly initialSize: DecimalString;
  /** What is still open, in coins. */
  size: DecimalString;
  /** Result of the parts already closed, before costs. */
  gross: DecimalString;
  fees: DecimalString;
  /** Funding paid (negative when received). */
  funding: DecimalString;
  /** Σ size × price of the exit fills, for the average exit price. */
  exitValue: DecimalString;
  readonly stop: DecimalString | null;
  takeProfits: readonly TakeProfitLeg[];
  readonly trailing: TrailingExit | null;
  readonly breakeven: BreakevenExit | null;
  readonly closeAt: number | null;
  /** Where the venue would liquidate the isolated position. */
  readonly liquidation: DecimalString;
}

/** An exit that a candle triggers, before slippage. */
export interface PlannedExit {
  readonly size: DecimalString;
  readonly reference: DecimalString;
  readonly reason: ExitReason;
  /** A stop pays the stop's extra slippage. */
  readonly stop: boolean;
}

const ZERO = decimal('0');
const ONE = decimal('1');
const RATIO_PLACES = 18;

export function exitSideOf(side: PositionSide): OrderSide {
  return side === 'long' ? 'sell' : 'buy';
}

/** The price is at or past the level against the position (down for a long). */
function against(price: DecimalString, level: DecimalString, side: PositionSide): boolean {
  const order = compareDecimals(price, level);
  return side === 'long' ? order <= 0 : order >= 0;
}

/** The price is at or past the level in the position's favour (up for a long). */
function inFavour(price: DecimalString, level: DecimalString, side: PositionSide): boolean {
  const order = compareDecimals(price, level);
  return side === 'long' ? order >= 0 : order <= 0;
}

function favourable(candle: BacktestCandle, side: PositionSide): DecimalString {
  return side === 'long' ? candle.high : candle.low;
}

function adverse(candle: BacktestCandle, side: PositionSide): DecimalString {
  return side === 'long' ? candle.low : candle.high;
}

/**
 * Hyperliquid's liquidation price of an isolated position (as the ticket shows it, Agents 3-10b):
 * the maintenance margin is half the initial margin at the market's highest leverage.
 */
export function liquidationPrice(
  entry: DecimalString,
  side: PositionSide,
  leverage: number,
  maxLeverage: number,
): DecimalString {
  const maintenance = divideDecimals(ONE, decimal(String(2 * maxLeverage)), RATIO_PLACES) ?? ZERO;
  const initial = divideDecimals(ONE, decimal(String(leverage)), RATIO_PLACES) ?? ONE;
  const long = side === 'long';
  const room = long ? subtractDecimals(ONE, maintenance) : addDecimals(ONE, maintenance);
  const share = divideDecimals(subtractDecimals(initial, maintenance), room, RATIO_PLACES) ?? ZERO;
  const factor = long ? subtractDecimals(ONE, share) : addDecimals(ONE, share);
  return roundDecimal(multiplyDecimals(entry, factor), PLACES);
}

interface TicketExits {
  stop: DecimalString | null;
  takeProfits: TakeProfitLeg[];
  trailing: TrailingExit | null;
  breakeven: BreakevenExit | null;
  closeAt: number | null;
}

/** The exits a ticket asked for, read back from its intents. */
function exitsOf(ticket: Ticket): TicketExits {
  const out: TicketExits = { stop: null, takeProfits: [], trailing: null, breakeven: null, closeAt: null };
  for (const { intent } of ticket.exits) {
    const { type } = intent;
    if (type.kind === 'trigger' && type.trigger === 'stop') out.stop = type.triggerPrice;
    if (type.kind === 'trigger' && type.trigger === 'take-profit') {
      out.takeProfits.push({ price: type.triggerPrice, size: intent.size });
    }
    if (type.kind === 'trailing') {
      out.trailing = { distance: type.distance, activation: type.activationPrice, best: null };
    }
    if (type.kind === 'breakeven') {
      out.breakeven = { afterGainBps: type.afterGainBps, offsetBps: type.offsetBps, stop: null };
    }
    if (type.kind === 'time-exit') out.closeAt = type.at.getTime();
  }
  return out;
}

export interface OpenedAt {
  readonly side: PositionSide;
  readonly ticket: Ticket;
  readonly leverage: number;
  readonly price: DecimalString;
  readonly fee: DecimalString;
  readonly at: number;
  readonly phase: Phase;
}

/** The position an entry opened, with the ticket's exits. */
export function openPosition(instrument: Instrument, opened: OpenedAt): SimPosition {
  const { side, ticket, leverage, price, fee, at, phase } = opened;
  const exits = exitsOf(ticket);
  return {
    side,
    leverage,
    entryPrice: price,
    openedAt: at,
    phase,
    initialSize: ticket.entry.size,
    size: ticket.entry.size,
    gross: ZERO,
    fees: fee,
    funding: ZERO,
    exitValue: ZERO,
    ...exits,
    liquidation: liquidationPrice(price, side, leverage, instrument.maxLeverage),
  };
}

/** The trailing stop where its best price and its distance put it, whatever it was before. */
function trailingTarget(trailing: TrailingExit, side: PositionSide, instrument: Instrument): DecimalString | null {
  return trailing.best === null ? null : trailStop(instrument, trailing.best, trailing.distance, exitSideOf(side));
}

/** Moves the trailing stop to its target, if that is a move the live one would make. */
function moveTrailing(trailing: TrailingExit, side: PositionSide, instrument: Instrument): void {
  const target = trailingTarget(trailing, side, instrument);
  if (target === null) return;
  const { stop } = trailing;
  const moves = stop === undefined || stopMoves(stop, target, exitSideOf(side), DEFAULT_MANAGED_OPTIONS.minMoveBps);
  if (moves) trailing.stop = target;
}

/** The strategy set the trailing distance again: a tighter one moves the stop, a wider one leaves it. */
export function setTrailDistance(
  position: Pick<SimPosition, 'side'>,
  trailing: TrailingExit,
  distance: TrailDistance,
  instrument: Instrument,
): void {
  // A position saved without its stop first gets the one it had.
  moveTrailing(trailing, position.side, instrument);
  trailing.distance = distance;
  moveTrailing(trailing, position.side, instrument);
}

/** What decides the stop of a position. */
export type ProtectedPosition = Pick<SimPosition, 'side' | 'stop' | 'trailing' | 'breakeven'>;

/** The stop that protects the position now: the tightest of the native, trailing and break-even ones. */
export function protectiveStop(
  position: ProtectedPosition,
  instrument: Instrument,
): { readonly price: DecimalString; readonly reason: ExitReason } | null {
  const { side, trailing, breakeven } = position;
  const candidates: { price: DecimalString; reason: ExitReason }[] = [];
  if (position.stop !== null) candidates.push({ price: position.stop, reason: 'stop' });
  if (trailing !== null) {
    const price = trailing.stop ?? trailingTarget(trailing, side, instrument);
    if (price !== null) candidates.push({ price, reason: 'trailing' });
  }
  if (breakeven !== null && breakeven.stop !== null) candidates.push({ price: breakeven.stop, reason: 'breakeven' });
  let tightest: { price: DecimalString; reason: ExitReason } | null = null;
  for (const candidate of candidates) {
    if (tightest === null || inFavour(candidate.price, tightest.price, side)) tightest = candidate;
  }
  return tightest;
}

/** Take profits the candle reached, nearest first, each at its price (or the open, past it). */
function takeProfitsHit(position: SimPosition, candle: BacktestCandle): PlannedExit[] {
  const best = favourable(candle, position.side);
  const out: PlannedExit[] = [];
  for (const leg of position.takeProfits) {
    if (!inFavour(best, leg.price, position.side)) continue;
    const reference = inFavour(candle.open, leg.price, position.side) ? candle.open : leg.price;
    out.push({ size: leg.size, reference, reason: 'take-profit', stop: false });
  }
  return out;
}

/**
 * What the candle closes of the position: a liquidation or a stop (all of it, before any take
 * profit), otherwise the take profits it reached.
 */
export function intrabarExits(position: SimPosition, candle: BacktestCandle, instrument: Instrument): PlannedExit[] {
  const { side, size, liquidation } = position;
  const worst = adverse(candle, side);
  const guard = protectiveStop(position, instrument);
  if (against(worst, liquidation, side) && (guard === null || against(guard.price, liquidation, side))) {
    return [{ size, reference: liquidation, reason: 'liquidation', stop: true }];
  }
  if (guard !== null && against(worst, guard.price, side)) {
    const reference = against(candle.open, guard.price, side) ? candle.open : guard.price;
    return [{ size, reference, reason: guard.reason, stop: true }];
  }
  return takeProfitsHit(position, candle);
}

/** The take profits still armed after the candle. */
export function remainingTakeProfits(position: SimPosition, candle: BacktestCandle): readonly TakeProfitLeg[] {
  const best = favourable(candle, position.side);
  return position.takeProfits.filter((leg) => !inFavour(best, leg.price, position.side));
}

/** After a candle the position lived through: the trailing follows its best, the break-even arms. */
export function afterCandle(position: SimPosition, candle: BacktestCandle, instrument: Instrument): void {
  const { side, trailing, breakeven } = position;
  const best = favourable(candle, side);
  if (trailing !== null) {
    const { activation } = trailing;
    if (trailing.best !== null || activation === null || inFavour(best, activation, side)) {
      trailing.best = trailing.best === null || inFavour(best, trailing.best, side) ? best : trailing.best;
      moveTrailing(trailing, side, instrument);
    }
  }
  if (breakeven !== null && breakeven.stop === null) {
    const target = shiftedByBps(position.entryPrice, breakeven.afterGainBps, side === 'long' ? 1 : -1);
    if (inFavour(best, target, side)) {
      breakeven.stop = breakevenStop(instrument, position.entryPrice, breakeven.offsetBps, exitSideOf(side));
    }
  }
}
