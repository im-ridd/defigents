import { DomainError } from '../errors.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals, multiplyDecimals, subtractDecimals } from '../decimal-math.ts';
import { notionalOf, roundPrice, roundSize, type Instrument, type OrderSide } from './instrument.ts';
import { BREAKEVEN_OFFSET_BPS } from './managed.ts';
import type { OrderIntent, TrailDistance } from './order.ts';
import { shiftedByBps } from './risk.ts';

/**
 * The exits of an order or of an open position (Agents 3-7a, 8-4d): take profits and stops, each for
 * a share of it, and the exits the engine manages (trailing, break-even, time), as intents with
 * every price rounded to the venue's rule.
 */

/** A take profit or a stop at this price for a share of the position (whole percent). */
export interface ExitStep {
  readonly price: DecimalString;
  readonly percent: number;
}

/** The exits asked with an order, or later on an open position. */
export interface ExitInput {
  /** Each with the share it closes; the shares add up to 100 at most. */
  readonly takeProfits?: readonly ExitStep[] | undefined;
  readonly stopLosses?: readonly ExitStep[] | undefined;
  readonly trailing?:
    { readonly distance: TrailDistance; readonly activationPrice?: DecimalString | undefined } | undefined;
  /** The stop goes to the entry once the position gains this much. */
  readonly breakevenAfterBps?: number | undefined;
  /** The position closes at this time. */
  readonly closeAt?: Date | undefined;
}

export interface TicketOptions {
  /** How far from the mark a market order may pay or take. */
  readonly slippageBps: number;
  /** How far past its trigger a take profit or stop may fill (it turns into a market order). */
  readonly triggerSlippageBps: number;
}

/**
 * An exit of a ticket. `withEntry`: sent in the entry's action (the venue arms it when the entry
 * fills); otherwise it waits for the entry to fill (exits in steps, those the engine manages), or
 * goes at once on a position already open.
 */
export interface TicketExit {
  readonly intent: OrderIntent;
  readonly withEntry: boolean;
}

/** The order cannot be made as asked; the message is for the user. */
export class InvalidOrderError extends DomainError {
  readonly code = 'INVALID_ORDER';
}

export const DEFAULT_TICKET_OPTIONS: TicketOptions = { slippageBps: 100, triggerSlippageBps: 500 };

const ZERO = decimal('0');
/** Take profits, and stops, of one order. */
const MAX_STEPS = 4;
const MIN_TRAIL_BPS = 10;
const MAX_TRAIL_BPS = 5000;
const MAX_BREAKEVEN_BPS = 5000;
/** A time exit at least this far ahead, and at most this far. */
const MIN_CLOSE_AHEAD_MS = 60_000;
const MAX_CLOSE_AHEAD_MS = 30 * 86_400_000;

export type ExitBase = Omit<OrderIntent, 'side' | 'type' | 'reduceOnly' | 'size'>;
type Trigger = 'take-profit' | 'stop';

const STEP_NAME = { 'take-profit': 'take profit', stop: 'stop' } as const;

export function opposite(side: OrderSide): OrderSide {
  return side === 'buy' ? 'sell' : 'buy';
}

/** The price a trigger order fills at worst: past its trigger, against the side that sells or buys. */
export function triggerIntent(
  base: ExitBase,
  side: OrderSide,
  size: DecimalString,
  trigger: Trigger,
  instrument: Instrument,
  triggerAt: DecimalString,
  slippageBps: number,
): OrderIntent {
  const triggerPrice = roundPrice(instrument, triggerAt, side);
  const worst = shiftedByBps(triggerPrice, slippageBps, side === 'buy' ? 1 : -1);
  return {
    ...base,
    side,
    size,
    reduceOnly: true,
    type: { kind: 'trigger', trigger, triggerPrice, worstPrice: roundPrice(instrument, worst, side) },
  };
}

/** A take profit above the price for a long (below for a short), a stop on the other side. */
export function checkExitPrice(trigger: Trigger, price: DecimalString, long: boolean, reference: DecimalString): void {
  const above = trigger === 'take-profit' ? long : !long;
  const side = compareDecimals(price, reference);
  if (above ? side <= 0 : side >= 0) {
    throw new InvalidOrderError(`The ${STEP_NAME[trigger]} must be ${above ? 'above' : 'below'} the price`);
  }
}

const totalOf = (steps: readonly ExitStep[]): number => steps.reduce((sum, step) => sum + step.percent, 0);

/**
 * Each step's size: its share rounded down to the lot; when they close everything, the last one
 * takes what is left.
 */
function stepSizes(
  instrument: Instrument,
  size: DecimalString,
  steps: readonly ExitStep[],
  name: string,
): DecimalString[] {
  if (steps.length > MAX_STEPS) throw new InvalidOrderError(`At most ${MAX_STEPS} ${name}s`);
  const total = totalOf(steps);
  if (steps.some((step) => !Number.isInteger(step.percent) || step.percent < 1) || total > 100) {
    throw new InvalidOrderError(`The ${name} shares must be whole percents, 100% in all at most`);
  }
  let left = size;
  return steps.map((step, i) => {
    const share = multiplyDecimals(multiplyDecimals(size, decimal(String(step.percent))), decimal('0.01'));
    const part = total === 100 && i === steps.length - 1 ? left : roundSize(instrument, share);
    left = subtractDecimals(left, part);
    return part;
  });
}

function tooSmall(instrument: Instrument, size: DecimalString, price: DecimalString): boolean {
  return compareDecimals(size, ZERO) <= 0 || compareDecimals(notionalOf(size, price), instrument.minNotional) < 0;
}

/** The take profits: a single one for everything can go `withEntry`, steps wait for the fill. */
function takeProfits(place: ExitPlace, steps: readonly ExitStep[]): TicketExit[] {
  const { instrument, base, side, size, options } = place;
  const sizes = stepSizes(instrument, size, steps, 'take profit');
  const withEntry = options.withEntry && steps.length === 1 && totalOf(steps) === 100;
  return steps.map((step, i) => {
    const part = sizes[i] ?? ZERO;
    if (tooSmall(instrument, part, step.price)) {
      throw new InvalidOrderError(`Each take profit must be worth at least ${instrument.minNotional} USDC`);
    }
    return {
      intent: triggerIntent(base, side, part, 'take-profit', instrument, step.price, options.triggerSlippageBps),
      withEntry,
    };
  });
}

/** The stop reached last: the lowest for a long, the highest for a short. */
function furthest(steps: readonly ExitStep[], long: boolean): ExitStep | undefined {
  const nearestFirst = steps.toSorted((a, b) => (long ? -1 : 1) * compareDecimals(a.price, b.price));
  return nearestFirst.at(-1);
}

/**
 * The stops. When they close everything, the one reached last goes `withEntry` for the whole size
 * (it closes what the others left): the position is never without a stop, not even in the moment
 * between the fill and the others.
 */
function stops(place: ExitPlace, steps: readonly ExitStep[]): TicketExit[] {
  const { instrument, base, side, size, options } = place;
  const sizes = stepSizes(instrument, size, steps, 'stop');
  const last = options.withEntry && totalOf(steps) === 100 ? furthest(steps, side === 'sell') : undefined;
  return steps.map((step, i) => {
    const part = sizes[i] ?? ZERO;
    if (step.percent < 100 && tooSmall(instrument, part, step.price)) {
      throw new InvalidOrderError(`Each stop must be worth at least ${instrument.minNotional} USDC`);
    }
    const closes = step === last ? size : part;
    return {
      intent: triggerIntent(base, side, closes, 'stop', instrument, step.price, options.triggerSlippageBps),
      withEntry: step === last,
    };
  });
}

function trailingIntent(
  instrument: Instrument,
  base: ExitBase,
  side: OrderSide,
  size: DecimalString,
  trailing: NonNullable<ExitInput['trailing']>,
  reference: DecimalString,
): OrderIntent {
  const { distance } = trailing;
  if (distance.unit === 'bps') {
    if (!Number.isInteger(distance.value) || distance.value < MIN_TRAIL_BPS || distance.value > MAX_TRAIL_BPS) {
      throw new InvalidOrderError('The trailing distance must be between 0.1% and 50%');
    }
  } else if (compareDecimals(distance.value, ZERO) <= 0 || compareDecimals(distance.value, reference) >= 0) {
    throw new InvalidOrderError('The trailing distance must be above zero and below the price');
  }
  const activation = trailing.activationPrice;
  if (activation !== undefined && compareDecimals(activation, ZERO) <= 0) {
    throw new InvalidOrderError('The activation price must be above zero');
  }
  const activationPrice = activation === undefined ? null : roundPrice(instrument, activation, side);
  return { ...base, side, size, reduceOnly: true, type: { kind: 'trailing', distance, activationPrice } };
}

function breakevenIntent(base: ExitBase, side: OrderSide, size: DecimalString, afterGainBps: number): OrderIntent {
  if (!Number.isInteger(afterGainBps) || afterGainBps <= BREAKEVEN_OFFSET_BPS || afterGainBps > MAX_BREAKEVEN_BPS) {
    throw new InvalidOrderError('The break-even gain must be between 0.11% and 50%');
  }
  return {
    ...base,
    side,
    size,
    reduceOnly: true,
    type: { kind: 'breakeven', afterGainBps, offsetBps: BREAKEVEN_OFFSET_BPS },
  };
}

/** A time exit must be at least a minute ahead and at most 30 days. */
export function checkCloseAt(closeAt: Date, now: Date): void {
  const ahead = closeAt.getTime() - now.getTime();
  if (ahead < MIN_CLOSE_AHEAD_MS || ahead > MAX_CLOSE_AHEAD_MS) {
    throw new InvalidOrderError('The closing time must be between a minute and 30 days from now');
  }
}

/** Where the exits go: the position they close and how. */
interface ExitPlace {
  readonly instrument: Instrument;
  readonly base: ExitBase;
  /** The side that closes. */
  readonly side: OrderSide;
  readonly size: DecimalString;
  readonly options: ExitOptions;
}

export type ExitOptions = Pick<TicketOptions, 'triggerSlippageBps'> & { readonly withEntry: boolean };

/** Those the engine keeps, for the whole position. */
function managedExits({ instrument, base, side, size }: ExitPlace, input: ExitInput, reference: DecimalString) {
  const managed: OrderIntent[] = [];
  if (input.trailing !== undefined) {
    managed.push(trailingIntent(instrument, base, side, size, input.trailing, reference));
  }
  if (input.breakevenAfterBps !== undefined) managed.push(breakevenIntent(base, side, size, input.breakevenAfterBps));
  if (input.closeAt !== undefined) {
    managed.push({ ...base, side, size, reduceOnly: true, type: { kind: 'time-exit', at: input.closeAt } });
  }
  return managed.map((intent): TicketExit => ({ intent, withEntry: false }));
}

/**
 * The exits of a position of `size` opened on `entrySide`, checked against `reference` (the
 * entry's price, or the mark).
 */
export function exitPlan(
  instrument: Instrument,
  entrySide: OrderSide,
  size: DecimalString,
  reference: DecimalString,
  input: ExitInput,
  options: ExitOptions,
): TicketExit[] {
  const long = entrySide === 'buy';
  for (const step of input.takeProfits ?? []) checkExitPrice('take-profit', step.price, long, reference);
  for (const step of input.stopLosses ?? []) checkExitPrice('stop', step.price, long, reference);
  const base: ExitBase = { venue: instrument.venue, market: instrument.market, bot: null };
  const place: ExitPlace = { instrument, base, side: opposite(entrySide), size, options };
  return [
    ...takeProfits(place, input.takeProfits ?? []),
    ...stops(place, input.stopLosses ?? []),
    ...managedExits(place, input, reference),
  ];
}

export function hasExits(input: ExitInput): boolean {
  return (
    (input.takeProfits?.length ?? 0) > 0 ||
    (input.stopLosses?.length ?? 0) > 0 ||
    input.trailing !== undefined ||
    input.breakevenAfterBps !== undefined ||
    input.closeAt !== undefined
  );
}
