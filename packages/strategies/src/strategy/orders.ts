import {
  addDecimals,
  BREAKEVEN_OFFSET_BPS,
  buildTicket,
  compareDecimals,
  decimal,
  decimalFromNumber,
  divideDecimals,
  InvalidOrderError,
  multiplyDecimals,
  negateDecimal,
  notionalOf,
  roundPrice,
  roundSize,
  shiftedByBps,
  subtractDecimals,
  type DecimalString,
  type ExitInput,
  type ExitStep,
  type Instrument,
  type OrderIntent,
  type OrderSide,
  type Ticket,
  type TrailDistance,
} from '@defigents/core';
import type { BotParams } from '../definition/params.ts';
import type { Distance, Sizing, StrategyDefinition, Target } from '../definition/schema.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { resolvedKey, type CompiledStrategy } from './compile.ts';
import type { EntryBlock, PositionSide } from './events.ts';

/**
 * From a decision to exact orders (ADR 0040, "numeri"): the indicators decide in `number`, but every
 * price and size that leaves here is an exact decimal rounded to the market's tick and lot. Sizes,
 * stops and take profits are worked out from the price at the close of the bar that decided; exits go
 * through the same ticket as a manual order (Agents 3-7a), so a bot's position has the same native stop.
 */

const ZERO = decimal('0');
const BPS = decimal('0.0001');
/** Places of the intermediate divisions, before rounding to the lot. */
const PLACES = 18;
const MAX_BREAKEVEN_BPS = 5_000;

/** Everything fixed for one bot. */
export interface BotOrders {
  readonly compiled: CompiledStrategy;
  readonly params: BotParams;
  readonly instrument: Instrument;
  readonly bot: string | null;
  /** The risk level's leverage, within the market's. */
  readonly leverage: number;
  readonly sizeFactor: DecimalString;
}

/** The bar that decided: the price its orders start from (exact) and its snapshot. */
export interface Decision {
  /** The bar's close, or the price then of the venue the bot trades on when the candles are another's. */
  readonly price: DecimalString;
  readonly values: Readonly<Record<string, number | null>>;
  /** Close time of the bar, ms. */
  readonly now: number;
}

const ofBps = (value: DecimalString, bps: number): DecimalString =>
  multiplyDecimals(value, multiplyDecimals(decimal(String(bps)), BPS));

const positive = (value: DecimalString | null): DecimalString | null =>
  value !== null && compareDecimals(value, ZERO) > 0 ? value : null;

function entrySide(side: PositionSide): OrderSide {
  return side === 'long' ? 'buy' : 'sell';
}

function exitSide(side: PositionSide): OrderSide {
  return side === 'long' ? 'sell' : 'buy';
}

/** `multiple × the indicator's value`, as an exact decimal; null if unknown or not above zero. */
function indicatorAmount(
  orders: BotOrders,
  decision: Decision,
  ref: { readonly indicator: string; readonly output?: string | undefined; readonly multiple: number },
): DecimalString | null {
  const value = decision.values[resolvedKey(orders.compiled, ref.indicator, ref.output)];
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return positive(decimalFromNumber(ref.multiple * value));
}

/** A distance from the price in price units. */
function distanceAmount(orders: BotOrders, decision: Decision, distance: Distance): DecimalString | null {
  if ('bps' in distance) return ofBps(decision.price, distance.bps);
  return indicatorAmount(orders, decision, distance);
}

/** A gain from the price in price units; `r` is a multiple of the initial stop's distance. */
function targetAmount(orders: BotOrders, decision: Decision, target: Target, risk: DecimalString) {
  if ('r' in target) return positive(multiplyDecimals(risk, decimalFromNumber(target.r)));
  return distanceAmount(orders, decision, target);
}

/** The price `amount` away from the decision's: in the position's favour (`gain`) or against it. */
function priceAway(
  orders: BotOrders,
  decision: Decision,
  side: PositionSide,
  amount: DecimalString,
  gain: boolean,
): DecimalString | null {
  const up = (side === 'long') === gain;
  const raw = up ? addDecimals(decision.price, amount) : subtractDecimals(decision.price, amount);
  return positive(raw) === null ? null : roundPrice(orders.instrument, raw, exitSide(side));
}

/** The position's value the sizing asks for, before the risk level and the caps. */
function wantedNotional(
  sizing: Sizing,
  orders: BotOrders,
  decision: Decision,
  base: DecimalString,
  risk: DecimalString,
): DecimalString | null {
  switch (sizing.kind) {
    case 'fixed':
      return sizing.notional;
    case 'budget':
      return ofBps(base, sizing.bps);
    case 'risk':
      return divideDecimals(multiplyDecimals(ofBps(base, sizing.bps), decision.price), risk, PLACES) ?? null;
    case 'volatility': {
      const move = indicatorAmount(orders, decision, sizing);
      if (move === null) return null;
      return divideDecimals(multiplyDecimals(ofBps(base, sizing.bps), decision.price), move, PLACES) ?? null;
    }
  }
}

/**
 * The size in coins: what the sizing asks times the risk level, never above `base × leverage` at the
 * worst price the entry accepts (the bot's mandate holds exactly that much per order).
 */
function positionSize(
  orders: BotOrders,
  decision: Decision,
  side: PositionSide,
  base: DecimalString,
  risk: DecimalString,
): DecimalString | null {
  const { definition } = orders.compiled;
  const wanted = wantedNotional(definition.sizing, orders, decision, base, risk);
  if (wanted === null) return null;
  const notional = multiplyDecimals(wanted, orders.sizeFactor);
  const worst = shiftedByBps(decision.price, definition.execution.slippageBps, side === 'long' ? 1 : -1);
  const cap = multiplyDecimals(base, decimal(String(orders.leverage)));
  const size = divideDecimals(notional, decision.price, PLACES);
  const most = divideDecimals(cap, worst, PLACES);
  if (size === undefined || most === undefined) return null;
  return roundSize(orders.instrument, compareDecimals(size, most) <= 0 ? size : most);
}

function takeProfits(
  orders: BotOrders,
  decision: Decision,
  side: PositionSide,
  risk: DecimalString,
): ExitStep[] | null {
  const steps: ExitStep[] = [];
  for (const step of orders.compiled.definition.exits.takeProfits ?? []) {
    const amount = targetAmount(orders, decision, step.at, risk);
    const price = amount === null ? null : priceAway(orders, decision, side, amount, true);
    if (price === null) return null;
    steps.push({ price, percent: step.percent });
  }
  return steps;
}

function trailing(orders: BotOrders, decision: Decision, side: PositionSide, risk: DecimalString) {
  const config = orders.compiled.definition.exits.trailing;
  if (config === undefined) return undefined;
  const distance = trailDistance(orders, decision, config.distance);
  if (distance === null) return null;
  if (config.activateAfter === undefined) return { distance };
  const amount = targetAmount(orders, decision, config.activateAfter, risk);
  const activationPrice = amount === null ? null : priceAway(orders, decision, side, amount, true);
  return activationPrice === null ? null : { distance, activationPrice };
}

/** The trailing distance at this bar: basis points as they are, an indicator multiple as a price. */
export function trailDistance(orders: BotOrders, decision: Decision, distance: Distance): TrailDistance | null {
  if ('bps' in distance) return { unit: 'bps', value: distance.bps };
  const amount = indicatorAmount(orders, decision, distance);
  const value = amount === null ? null : positive(roundPrice(orders.instrument, amount, 'buy'));
  return value === null ? null : { unit: 'price', value };
}

/** Break-even after a gain, in whole basis points of the price, between the fees' offset and 50%. */
function breakevenBps(orders: BotOrders, decision: Decision, risk: DecimalString): number | null | undefined {
  const config = orders.compiled.definition.exits.breakeven;
  if (config === undefined) return undefined;
  const amount = targetAmount(orders, decision, config.after, risk);
  if (amount === null) return null;
  const bps = Number(divideDecimals(multiplyDecimals(amount, decimal('10000')), decision.price, 0) ?? '0');
  return Math.min(MAX_BREAKEVEN_BPS, Math.max(BREAKEVEN_OFFSET_BPS + 1, bps));
}

function closeAt(definition: StrategyDefinition, now: number): Date | undefined {
  const bars = definition.exits.timeExit?.bars;
  return bars === undefined ? undefined : new Date(now + bars * timeframeMs(definition.timeframe));
}

/** The exits of a new position, or null when one of them cannot be priced at this bar. */
function exitsFor(
  orders: BotOrders,
  decision: Decision,
  side: PositionSide,
  stop: DecimalString,
  risk: DecimalString,
): ExitInput | null {
  const steps = takeProfits(orders, decision, side, risk);
  const trail = trailing(orders, decision, side, risk);
  const breakeven = breakevenBps(orders, decision, risk);
  if (steps === null || trail === null || breakeven === null) return null;
  return {
    stopLosses: [{ price: stop, percent: 100 }],
    takeProfits: steps.length > 0 ? steps : undefined,
    trailing: trail,
    breakevenAfterBps: breakeven,
    closeAt: closeAt(orders.compiled.definition, decision.now),
  };
}

function withBot(intent: OrderIntent, bot: string | null): OrderIntent {
  return { ...intent, bot };
}

export type OpenResult =
  | { readonly ok: true; readonly ticket: Ticket }
  | { readonly ok: false; readonly reason: EntryBlock; readonly detail: string | null };

const refused = (reason: EntryBlock, detail: string | null = null): OpenResult => ({ ok: false, reason, detail });

/**
 * The ticket of a new position on `side`: size from the sizing on `base` (the budget, or less after
 * losses), stop and exits from the definition, all rounded to the market's rules.
 */
export function openTicket(orders: BotOrders, decision: Decision, side: PositionSide, base: DecimalString): OpenResult {
  if (compareDecimals(base, ZERO) <= 0) return refused('no-funds');
  const { definition } = orders.compiled;
  const stopAmount = distanceAmount(orders, decision, definition.exits.stop);
  const stop = stopAmount === null ? null : priceAway(orders, decision, side, stopAmount, false);
  if (stop === null) return refused('invalid-order', 'the stop cannot be placed at this price');
  const risk = side === 'long' ? subtractDecimals(decision.price, stop) : subtractDecimals(stop, decision.price);
  if (compareDecimals(risk, ZERO) <= 0) return refused('invalid-order', 'the stop is too close to the price');
  const size = positionSize(orders, decision, side, base, risk);
  if (size === null || compareDecimals(notionalOf(size, decision.price), orders.instrument.minNotional) < 0) {
    return refused('too-small');
  }
  const exits = exitsFor(orders, decision, side, stop, risk);
  if (exits === null) return refused('invalid-order', 'an exit cannot be placed at this price');
  try {
    const ticket = buildTicket(
      orders.instrument,
      decision.price,
      { ...exits, side: entrySide(side), size, kind: 'market', reduceOnly: false },
      { slippageBps: definition.execution.slippageBps, triggerSlippageBps: definition.execution.triggerSlippageBps },
    );
    return {
      ok: true,
      ticket: {
        ...ticket,
        entry: withBot(ticket.entry, orders.bot),
        exits: ticket.exits.map((exit) => ({ ...exit, intent: withBot(exit.intent, orders.bot) })),
      },
    };
  } catch (error) {
    if (error instanceof InvalidOrderError) return refused('invalid-order', error.message);
    throw error;
  }
}

/** A reduce-only market order that closes the whole `position` (signed); null when nothing is held. */
export function closeIntent(orders: BotOrders, decision: Decision, position: DecimalString): OrderIntent | null {
  const held = compareDecimals(position, ZERO);
  if (held === 0) return null;
  const side: OrderSide = held > 0 ? 'sell' : 'buy';
  const size = roundSize(orders.instrument, held > 0 ? position : negateDecimal(position));
  if (compareDecimals(size, ZERO) <= 0) return null;
  const slippage = orders.compiled.definition.execution.slippageBps;
  const worst = shiftedByBps(decision.price, slippage, side === 'buy' ? 1 : -1);
  return {
    venue: orders.instrument.venue,
    market: orders.instrument.market,
    side,
    size,
    type: { kind: 'market', worstPrice: roundPrice(orders.instrument, worst, side) },
    reduceOnly: true,
    bot: orders.bot,
  };
}
