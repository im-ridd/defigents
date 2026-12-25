import { decimal, type DecimalString } from '../decimal.ts';
import {
  compareDecimals,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  roundToStep,
  subtractDecimals,
} from '../decimal-math.ts';
import { DomainError } from '../errors.ts';
import { notionalOf, roundPrice, roundSize, type Instrument, type OrderSide } from './instrument.ts';
import type { OrderIntent } from './order.ts';
import { shiftedByBps } from './risk.ts';
import type { VenuePositionRecord } from './venue.ts';

/**
 * Emergencies (Agents 3-7b, ADR 0042): closing everything at once ("Flatten"), and the liquidation
 * guard, which warns when a position nears its liquidation price and then reduces it. Both only
 * reduce risk with reduce-only market orders: the signer signs them without a mandate, while paused
 * too. Pure: the engine gives positions and marks, these say what to send.
 */

/** A wallet's liquidation guard: on by default, its thresholds editable per wallet. */
export interface LiquidationGuard {
  readonly enabled: boolean;
  /**
   * Alert when the mark is this close to the liquidation price (basis points of the mark: 1000 =
   * 10%), or closer where the position starts nearer than twice this (`guardFor`).
   */
  readonly alertBps: number;
  /** Reduce the position when it is this close, or closer in the same way. */
  readonly reduceBps: number;
  /** Share of the position each reduction closes, in whole percent. */
  readonly reducePercent: number;
}

/** The user's choice of 2026-12-16: alert at 10%, reduce a quarter at 5%. */
export const DEFAULT_LIQUIDATION_GUARD: LiquidationGuard = {
  enabled: true,
  alertBps: 1000,
  reduceBps: 500,
  reducePercent: 25,
};

/** Bounds of the thresholds a user may set. */
export const LIQUIDATION_GUARD_BOUNDS = {
  minAlertBps: 200,
  maxAlertBps: 5000,
  minReduceBps: 100,
  minReducePercent: 10,
  maxReducePercent: 100,
} as const;

export class InvalidGuardError extends DomainError {
  readonly code = 'INVALID_GUARD';
}

/** Throws `InvalidGuardError` with a message for the user when the thresholds do not hold together. */
export function checkGuard(guard: LiquidationGuard): void {
  const b = LIQUIDATION_GUARD_BOUNDS;
  const whole = [guard.alertBps, guard.reduceBps, guard.reducePercent].every((n) => Number.isInteger(n));
  if (!whole) throw new InvalidGuardError('The thresholds must be whole numbers');
  if (guard.alertBps < b.minAlertBps || guard.alertBps > b.maxAlertBps) {
    throw new InvalidGuardError(
      `The alert distance must be between ${b.minAlertBps / 100}% and ${b.maxAlertBps / 100}%`,
    );
  }
  if (guard.reduceBps < b.minReduceBps || guard.reduceBps >= guard.alertBps) {
    throw new InvalidGuardError(
      `The reduce distance must be at least ${b.minReduceBps / 100}% and closer than the alert distance`,
    );
  }
  if (guard.reducePercent < b.minReducePercent || guard.reducePercent > b.maxReducePercent) {
    throw new InvalidGuardError(
      `Each reduction must close between ${b.minReducePercent}% and ${b.maxReducePercent}% of the position`,
    );
  }
}

/** The new guard protects less than the old one somewhere: off, a later alert or reduction, a smaller cut. */
export function loosensGuard(before: LiquidationGuard, after: LiquidationGuard): boolean {
  if (!before.enabled) return false;
  return (
    !after.enabled ||
    after.alertBps < before.alertBps ||
    after.reduceBps < before.reduceBps ||
    after.reducePercent < before.reducePercent
  );
}

const ZERO = decimal('0');
const BPS = decimal('10000');

function abs(value: DecimalString): DecimalString {
  return compareDecimals(value, ZERO) < 0 ? negateDecimal(value) : value;
}

/**
 * How far the mark is from the position's liquidation price, in whole basis points of the mark
 * (rounded down); 0 once past it, null without a liquidation price or a position.
 */
export function liquidationDistanceBps(position: VenuePositionRecord, mark: DecimalString): number | null {
  const held = compareDecimals(position.size, ZERO);
  if (position.liquidationPrice === null || held === 0 || compareDecimals(mark, ZERO) <= 0) return null;
  const gap =
    held > 0 ? subtractDecimals(mark, position.liquidationPrice) : subtractDecimals(position.liquidationPrice, mark);
  if (compareDecimals(gap, ZERO) <= 0) return 0;
  const points = divideDecimals(multiplyDecimals(gap, BPS), mark, 0);
  return points === undefined ? null : Number(points);
}

/**
 * The guard's thresholds for one position: those chosen, but at most half (alert) and a quarter
 * (reduce) of the distance the position had at its entry. With high leverage it starts closer to
 * its liquidation than the thresholds themselves: 9% away at 10x, 4% at 20x.
 */
export function guardFor(guard: LiquidationGuard, position: VenuePositionRecord): LiquidationGuard {
  const start = position.entryPrice === null ? null : liquidationDistanceBps(position, position.entryPrice);
  // Nothing to compare with: no entry, or a liquidation price already past it.
  if (start === null || start === 0) return guard;
  return {
    ...guard,
    alertBps: Math.min(guard.alertBps, Math.floor(start / 2)),
    reduceBps: Math.min(guard.reduceBps, Math.floor(start / 4)),
  };
}

/**
 * A reduce-only market order that closes `size` of the position, filling at most `slippageBps` away
 * from the mark.
 */
export function closingIntent(
  instrument: Instrument,
  positionSize: DecimalString,
  size: DecimalString,
  mark: DecimalString,
  slippageBps: number,
): OrderIntent {
  const side: OrderSide = compareDecimals(positionSize, ZERO) > 0 ? 'sell' : 'buy';
  const worst = shiftedByBps(mark, slippageBps, side === 'sell' ? -1 : 1);
  return {
    venue: instrument.venue,
    market: instrument.market,
    side,
    size,
    type: { kind: 'market', worstPrice: roundPrice(instrument, worst, side) },
    reduceOnly: true,
    bot: null,
  };
}

/** All of a position, rounded down to the lot; null when nothing tradable is held. */
export function wholePosition(instrument: Instrument, positionSize: DecimalString): DecimalString | null {
  const size = roundSize(instrument, abs(positionSize));
  return compareDecimals(size, ZERO) > 0 ? size : null;
}

/**
 * The share of a position one reduction closes: `percent` of it, but at least the venue's smallest
 * order (a smaller one would be refused), and never more than the position.
 */
export function reductionSize(
  instrument: Instrument,
  positionSize: DecimalString,
  percent: number,
  mark: DecimalString,
): DecimalString | null {
  const whole = wholePosition(instrument, positionSize);
  if (whole === null) return null;
  const share = roundSize(
    instrument,
    multiplyDecimals(multiplyDecimals(whole, decimal(String(percent))), decimal('0.01')),
  );
  if (compareDecimals(notionalOf(share, mark), instrument.minNotional) >= 0) return share;
  const smallest = divideDecimals(instrument.minNotional, mark, 18);
  if (smallest === undefined) return null;
  const least = roundToStep(smallest, instrument.lot, 'up');
  return compareDecimals(least, whole) < 0 ? least : whole;
}

export interface GuardOptions {
  /** A position is reduced at most this often. */
  readonly minReduceIntervalMs: number;
  /** How far from the mark a reduction may fill. */
  readonly slippageBps: number;
  /** A mark older than this tells nothing. */
  readonly maxMarkAgeMs: number;
}

/** The user's choice of 2026-12-16: at most one reduction every 2 minutes. */
export const DEFAULT_GUARD_OPTIONS: GuardOptions = {
  minReduceIntervalMs: 120_000,
  slippageBps: 300,
  maxMarkAgeMs: 15_000,
};

export interface GuardContext {
  readonly now: Date;
  readonly instrument: Instrument;
  readonly mark: { readonly price: DecimalString; readonly at: Date } | null;
  readonly position: VenuePositionRecord;
  /** When the guard last reduced this position (its last reduce-only order). */
  readonly lastReduceAt: Date | null;
  /** A reduction of this position is still on its way. */
  readonly reducing: boolean;
}

export type GuardStep =
  /** Far enough, or nothing known: nothing to do. */
  | { readonly kind: 'clear' }
  | { readonly kind: 'near'; readonly distanceBps: number }
  | { readonly kind: 'reduce'; readonly distanceBps: number; readonly intent: OrderIntent };

/** What the liquidation guard does for one position this round. */
export function guardStep(
  guard: LiquidationGuard,
  ctx: GuardContext,
  options: GuardOptions = DEFAULT_GUARD_OPTIONS,
): GuardStep {
  const { mark } = ctx;
  if (!guard.enabled || mark === null || ctx.now.getTime() - mark.at.getTime() > options.maxMarkAgeMs) {
    return { kind: 'clear' };
  }
  const distanceBps = liquidationDistanceBps(ctx.position, mark.price);
  const { alertBps, reduceBps } = guardFor(guard, ctx.position);
  if (distanceBps === null || distanceBps > alertBps) return { kind: 'clear' };
  const near = { kind: 'near', distanceBps } as const;
  if (distanceBps > reduceBps || ctx.reducing) return near;
  const last = ctx.lastReduceAt;
  if (last !== null && ctx.now.getTime() - last.getTime() < options.minReduceIntervalMs) return near;
  const size = reductionSize(ctx.instrument, ctx.position.size, guard.reducePercent, mark.price);
  if (size === null) return near;
  const intent = closingIntent(ctx.instrument, ctx.position.size, size, mark.price, options.slippageBps);
  return { kind: 'reduce', distanceBps, intent };
}
