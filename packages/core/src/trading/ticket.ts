import { DomainError } from '../errors.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals, multiplyDecimals, subtractDecimals } from '../decimal-math.ts';
import { isValidPrice, notionalOf, roundPrice, roundSize, type Instrument, type OrderSide } from './instrument.ts';
import type { MandateMarket, OrderMandate } from './mandate.ts';
import { BREAKEVEN_OFFSET_BPS } from './managed.ts';
import type { OrderIntent, TrailDistance } from './order.ts';
import { shiftedByBps } from './risk.ts';

/**
 * A manual order as the user fills it in (Agents 3-6b, 3-7a), made into intents: the entry and its
 * exits (take profits in steps, a stop, and the exits the engine manages: trailing, break-even,
 * time), with every price rounded to the venue's rule, and the one-time mandate that lets the signer
 * sign exactly this entry. Pure: the API reads the market and the mark, this decides.
 */

/** A take profit for a share of the position (whole percent). */
export interface TakeProfitStep {
  readonly price: DecimalString;
  readonly percent: number;
}

/** The exits asked with an order, or later on an open position. */
export interface ExitInput {
  /** Trigger prices with the share each closes; the shares add up to 100. */
  readonly takeProfits?: readonly TakeProfitStep[] | undefined;
  readonly stopLoss?: DecimalString | undefined;
  readonly trailing?:
    { readonly distance: TrailDistance; readonly activationPrice?: DecimalString | undefined } | undefined;
  /** The stop goes to the entry once the position gains this much. */
  readonly breakevenAfterBps?: number | undefined;
  /** The position closes at this time. */
  readonly closeAt?: Date | undefined;
}

export interface TicketInput extends ExitInput {
  readonly side: OrderSide;
  /** Base units of the market (coins), rounded down to the lot. */
  readonly size: DecimalString;
  readonly kind: 'market' | 'limit';
  /** For limit orders. */
  readonly limitPrice?: DecimalString | undefined;
  readonly postOnly?: boolean | undefined;
  /** Only shrinks a position: no exits, no mandate. */
  readonly reduceOnly: boolean;
}

export interface TicketOptions {
  /** How far from the mark a market order may pay or take. */
  readonly slippageBps: number;
  /** How far past its trigger a take profit or stop may fill (it turns into a market order). */
  readonly triggerSlippageBps: number;
}

/**
 * An exit of a ticket. `withEntry`: sent in the entry's action (the venue arms it when the entry
 * fills); otherwise it waits for the entry to fill (more take profit steps, the exits the engine
 * manages), or goes at once on a position already open.
 */
export interface TicketExit {
  readonly intent: OrderIntent;
  readonly withEntry: boolean;
}

export interface Ticket {
  readonly entry: OrderIntent;
  readonly exits: readonly TicketExit[];
  /** The price written in the entry: the limit, or the worst a market order accepts. */
  readonly price: DecimalString;
  /** Size × price: the most the entry is worth. */
  readonly notional: DecimalString;
}

/** The order cannot be made as asked; the message is for the user. */
export class InvalidOrderError extends DomainError {
  readonly code = 'INVALID_ORDER';
}

export const DEFAULT_TICKET_OPTIONS: TicketOptions = { slippageBps: 100, triggerSlippageBps: 500 };

const ZERO = decimal('0');
const MAX_TAKE_PROFITS = 4;
const MIN_TRAIL_BPS = 10;
const MAX_TRAIL_BPS = 5000;
const MAX_BREAKEVEN_BPS = 5000;
/** A time exit at least this far ahead, and at most this far. */
const MIN_CLOSE_AHEAD_MS = 60_000;
const MAX_CLOSE_AHEAD_MS = 30 * 86_400_000;

type ExitBase = Omit<OrderIntent, 'side' | 'type' | 'reduceOnly' | 'size'>;

function opposite(side: OrderSide): OrderSide {
  return side === 'buy' ? 'sell' : 'buy';
}

/** The price a trigger order fills at worst: past its trigger, against the side that sells or buys. */
function triggerIntent(
  base: ExitBase,
  side: OrderSide,
  size: DecimalString,
  trigger: 'take-profit' | 'stop',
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

function entryPrice(instrument: Instrument, mark: DecimalString, input: TicketInput, options: TicketOptions) {
  if (input.kind === 'limit') {
    const limit = input.limitPrice;
    if (limit === undefined || compareDecimals(limit, ZERO) <= 0) throw new InvalidOrderError('Enter a limit price');
    const price = roundPrice(instrument, limit, input.side);
    if (!isValidPrice(instrument, price)) throw new InvalidOrderError('The limit price is not valid on this market');
    return price;
  }
  const worst = shiftedByBps(mark, options.slippageBps, input.side === 'buy' ? 1 : -1);
  return roundPrice(instrument, worst, input.side);
}

/** Take profits above the price for a long (below for a short), a stop on the other side. */
function checkPrices(input: ExitInput, long: boolean, reference: DecimalString): void {
  for (const step of input.takeProfits ?? []) {
    const above = compareDecimals(step.price, reference) > 0;
    if (above !== long) throw new InvalidOrderError(`The take profit must be ${long ? 'above' : 'below'} the price`);
  }
  if (input.stopLoss !== undefined) {
    const below = compareDecimals(input.stopLoss, reference) < 0;
    if (below !== long) throw new InvalidOrderError(`The stop must be ${long ? 'below' : 'above'} the price`);
  }
}

/** Each step's size: its share rounded down to the lot, the last one takes what is left. */
function stepSizes(instrument: Instrument, size: DecimalString, steps: readonly TakeProfitStep[]): DecimalString[] {
  if (steps.length === 0) return [];
  if (steps.length > MAX_TAKE_PROFITS) throw new InvalidOrderError(`At most ${MAX_TAKE_PROFITS} take profits`);
  const total = steps.reduce((sum, step) => sum + step.percent, 0);
  if (steps.some((step) => !Number.isInteger(step.percent) || step.percent < 1) || total !== 100) {
    throw new InvalidOrderError('The take profit shares must add up to 100%');
  }
  let left = size;
  return steps.map((step, i) => {
    const share = multiplyDecimals(multiplyDecimals(size, decimal(String(step.percent))), decimal('0.01'));
    const part = i === steps.length - 1 ? left : roundSize(instrument, share);
    left = subtractDecimals(left, part);
    return part;
  });
}

function takeProfitIntents(
  instrument: Instrument,
  base: ExitBase,
  side: OrderSide,
  size: DecimalString,
  steps: readonly TakeProfitStep[],
  options: TicketOptions,
): OrderIntent[] {
  const sizes = stepSizes(instrument, size, steps);
  return steps.map((step, i) => {
    const part = sizes[i] ?? ZERO;
    if (compareDecimals(part, ZERO) <= 0 || compareDecimals(notionalOf(part, step.price), instrument.minNotional) < 0) {
      throw new InvalidOrderError(`Each take profit must be worth at least ${instrument.minNotional} USDC`);
    }
    return triggerIntent(base, side, part, 'take-profit', instrument, step.price, options.triggerSlippageBps);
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

/**
 * The exits of a position of `size` opened on `entrySide`, checked against `reference` (the
 * entry's price, or the mark). The stop and a single whole take profit can go `withEntry`.
 */
function exitPlan(
  instrument: Instrument,
  entrySide: OrderSide,
  size: DecimalString,
  reference: DecimalString,
  input: ExitInput,
  options: TicketOptions & { readonly withEntry: boolean },
): TicketExit[] {
  checkPrices(input, entrySide === 'buy', reference);
  const base: ExitBase = { venue: instrument.venue, market: instrument.market, bot: null };
  const side = opposite(entrySide);
  const steps = input.takeProfits ?? [];
  const single = options.withEntry && steps.length === 1;
  const exits: TicketExit[] = takeProfitIntents(instrument, base, side, size, steps, options).map((intent) => ({
    intent,
    withEntry: single,
  }));
  if (input.stopLoss !== undefined) {
    const stop = triggerIntent(base, side, size, 'stop', instrument, input.stopLoss, options.triggerSlippageBps);
    exits.push({ intent: stop, withEntry: options.withEntry });
  }
  const managed: OrderIntent[] = [];
  if (input.trailing !== undefined) {
    managed.push(trailingIntent(instrument, base, side, size, input.trailing, reference));
  }
  if (input.breakevenAfterBps !== undefined) managed.push(breakevenIntent(base, side, size, input.breakevenAfterBps));
  if (input.closeAt !== undefined) {
    managed.push({ ...base, side, size, reduceOnly: true, type: { kind: 'time-exit', at: input.closeAt } });
  }
  return [...exits, ...managed.map((intent) => ({ intent, withEntry: false }))];
}

function hasExits(input: ExitInput): boolean {
  return (
    (input.takeProfits?.length ?? 0) > 0 ||
    input.stopLoss !== undefined ||
    input.trailing !== undefined ||
    input.breakevenAfterBps !== undefined ||
    input.closeAt !== undefined
  );
}

export function buildTicket(
  instrument: Instrument,
  mark: DecimalString,
  input: TicketInput,
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): Ticket {
  const size = roundSize(instrument, input.size);
  if (compareDecimals(size, ZERO) <= 0)
    throw new InvalidOrderError(`The size is below the smallest step (${instrument.lot})`);
  const price = entryPrice(instrument, mark, input, options);
  const base = { venue: instrument.venue, market: instrument.market, size, bot: null };
  const type: OrderIntent['type'] =
    input.kind === 'limit'
      ? { kind: 'limit', price, timeInForce: input.postOnly === true ? 'post-only' : 'gtc' }
      : { kind: 'market', worstPrice: price };
  const entry: OrderIntent = { ...base, side: input.side, type, reduceOnly: input.reduceOnly };
  if (input.reduceOnly && hasExits(input)) throw new InvalidOrderError('A closing order takes no exits');
  const reference = input.kind === 'limit' ? price : mark;
  const exits = exitPlan(instrument, input.side, size, reference, input, { ...options, withEntry: true });
  return { entry, exits, price, notional: notionalOf(size, price) };
}

/** A position already open, as the exits for it need it. */
export interface OpenPosition {
  readonly side: 'long' | 'short';
  /** Coins, positive. */
  readonly size: DecimalString;
}

/**
 * Closes a position at the market, whole or a share of it (whole percent). A part, and what stays
 * open, must each be worth an order on the venue: a rest below that could not be reduced again.
 */
export function closeTicket(
  instrument: Instrument,
  mark: DecimalString,
  position: OpenPosition,
  percent = 100,
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): Ticket {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new InvalidOrderError('Choose a share of the position between 1% and 100%');
  }
  const share = multiplyDecimals(multiplyDecimals(position.size, decimal(String(percent))), decimal('0.01'));
  const size = percent === 100 ? position.size : roundSize(instrument, share);
  if (percent < 100) {
    const tooSmall = (part: DecimalString): boolean =>
      compareDecimals(notionalOf(part, mark), instrument.minNotional) < 0;
    if (tooSmall(size)) {
      throw new InvalidOrderError(`The part to close must be worth at least ${instrument.minNotional} USDC`);
    }
    if (tooSmall(subtractDecimals(position.size, size))) {
      throw new InvalidOrderError(
        `What is left would be worth less than ${instrument.minNotional} USDC: close the whole position instead`,
      );
    }
  }
  const side: OrderSide = position.side === 'long' ? 'sell' : 'buy';
  return buildTicket(instrument, mark, { side, size, kind: 'market', reduceOnly: true }, options);
}

/** Exits for a position already open: each goes on its own, at once or when the engine says. */
export function protectPosition(
  instrument: Instrument,
  mark: DecimalString,
  position: OpenPosition,
  input: ExitInput,
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): readonly TicketExit[] {
  if (!hasExits(input)) throw new InvalidOrderError('Choose at least one exit');
  const size = roundSize(instrument, position.size);
  if (compareDecimals(size, ZERO) <= 0) throw new InvalidOrderError('There is no position to protect');
  const entrySide: OrderSide = position.side === 'long' ? 'buy' : 'sell';
  return exitPlan(instrument, entrySide, size, mark, input, { ...options, withEntry: false });
}

/**
 * The mandate of one order: this market, this side, this price bound and value, the leverage asked;
 * it expires soon, and the signer signs nothing else inside it.
 */
export function ticketMandate(
  id: string,
  instrument: Instrument,
  ticket: Ticket,
  leverage: number,
  expiresAt: Date,
): OrderMandate {
  const { side } = ticket.entry;
  const market: MandateMarket = {
    asset: instrument.market,
    venueRef: instrument.venueRef,
    maxBuyPrice: side === 'buy' ? ticket.price : null,
    minSellPrice: side === 'sell' ? ticket.price : null,
  };
  return {
    kind: 'orders',
    id,
    venue: instrument.venue,
    markets: [market],
    sides: [side],
    maxOrderNotional: ticket.notional,
    maxTotalNotional: ticket.notional,
    maxLeverage: leverage,
    crossMargin: false,
    reduceOnly: false,
    expiresAt,
  };
}
