import {
  compareDecimals,
  decimal,
  decimalFromNumber,
  TRADING_VENUES,
  type DecimalString,
  type Instrument,
} from '@defigents/core';
import type { CompiledCondition, ConditionInputs } from '../conditions/evaluate.ts';
import type { BotParams } from '../definition/params.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { InvalidBotParamsError, StrategyEventError } from '../errors.ts';
import type { CompiledStrategy } from './compile.ts';
import {
  ENTRY_BLOCK_TEXT,
  type BotAccount,
  type EntryBlock,
  type PositionSide,
  type Signals,
  type StepResult,
  type StrategyEvent,
  type StrategyIntent,
} from './events.ts';
import { closeIntent, openTicket, trailDistance, type BotOrders, type Decision } from './orders.ts';
import { afterClose, NEW_PROTECTIONS, protectionBlock, withOrders, type ProtectionState } from './protections.ts';
import { advance, initialSeries, type SeriesState } from './series.ts';

/**
 * The strategy step (ADR 0042): `step(state, event) → { state, intents }`, pure and synchronous,
 * without I/O or clock (time comes with the event). Backtest, paper and live run this same code; the
 * state is plain JSON, saved by the bot and resumed after a restart.
 */

export interface StrategyState {
  /** When the last bar started (ms): bars come in order, one timeframe apart at least. */
  readonly lastBar: number | null;
  readonly series: SeriesState;
  /** The snapshot of the last bar, for crossings. */
  readonly previous: Readonly<Record<string, number | null>>;
  /** Run lengths of the conditions' `for` nodes. */
  readonly counters: readonly number[];
  /** The trailing distance (price units) last asked for the open position; null when there is none. */
  readonly trail: DecimalString | null;
  readonly protections: ProtectionState;
}

/** What is fixed for one bot: its parameters, its market's rules, its id on orders. */
export interface BotSetup {
  readonly params: BotParams;
  readonly instrument: Instrument;
  /** The bot's id, written on its orders; null in a backtest. */
  readonly bot: string | null;
}

/** A strategy bound to one bot. */
export interface BotStrategy {
  readonly compiled: CompiledStrategy;
  readonly params: BotParams;
  init(): StrategyState;
  step(state: StrategyState, event: StrategyEvent): StepResult<StrategyState>;
}

const ZERO = decimal('0');

const NO_SIGNALS: Signals = { entryLong: false, entryShort: false, exitLong: false, exitShort: false };

interface Bound {
  readonly compiled: CompiledStrategy;
  readonly params: BotParams;
  readonly orders: BotOrders;
  readonly barMs: number;
}

type Result = StepResult<StrategyState>;

function quiet(state: StrategyState, signals: Signals = NO_SIGNALS): Result {
  return { state, intents: [], blocked: null, signals };
}

function checkSetup(compiled: CompiledStrategy, setup: BotSetup): void {
  const { instrument, params } = setup;
  if (instrument.kind !== 'perp' || !TRADING_VENUES.some((v) => v.venue === instrument.venue)) {
    throw new InvalidBotParamsError('This strategy trades perps of a venue the app serves');
  }
  if (instrument.symbol !== params.market || !compiled.definition.params.markets.includes(params.market)) {
    throw new InvalidBotParamsError(`The market ${instrument.symbol} is not the bot's`);
  }
}

function checkTime(bound: Bound, state: StrategyState, time: number): void {
  if (time % bound.barMs !== 0) throw new StrategyEventError(`A bar at ${time} is off the timeframe's grid`);
  if (state.lastBar !== null && time <= state.lastBar) {
    throw new StrategyEventError(`A bar at ${time} comes after the bar at ${state.lastBar}`);
  }
}

function evaluate(condition: CompiledCondition | null, inputs: ConditionInputs, counters: number[]): boolean {
  return condition === null ? false : condition(inputs, counters);
}

function signalsOf(bound: Bound, inputs: ConditionInputs, counters: number[]): Signals {
  const { conditions } = bound.compiled;
  return {
    entryLong: evaluate(conditions.entryLong, inputs, counters),
    entryShort: evaluate(conditions.entryShort, inputs, counters),
    exitLong: evaluate(conditions.exitLong, inputs, counters),
    exitShort: evaluate(conditions.exitShort, inputs, counters),
  };
}

/** The side to open: the one whose entry holds alone, if the user's choice allows it. */
function entryFor(bound: Bound, signals: Signals, side: PositionSide): boolean {
  const { sides } = bound.params;
  const allowed = sides === 'both' || sides === side;
  const mine = side === 'long' ? signals.entryLong : signals.entryShort;
  const other = side === 'long' ? signals.entryShort : signals.entryLong;
  return allowed && mine && !other;
}

function blocked(
  state: StrategyState,
  intents: StrategyIntent[],
  signals: Signals,
  reason: EntryBlock,
  detail: string | null,
): Result {
  const text = ENTRY_BLOCK_TEXT[reason];
  return { state, intents, blocked: { reason, message: detail === null ? text : `${text}: ${detail}` }, signals };
}

/** The trailing distance the ticket set in price units (an indicator multiple), to follow per bar. */
function trailOf(intents: readonly StrategyIntent[]): DecimalString | null {
  for (const intent of intents) {
    if (intent.kind !== 'open') continue;
    for (const exit of intent.ticket.exits) {
      const { type } = exit.intent;
      if (type.kind === 'trailing' && type.distance.unit === 'price') return type.distance.value;
    }
  }
  return null;
}

/** Opens `side` after the `intents` already asked (a close, when reversing), unless something blocks it. */
function open(
  bound: Bound,
  state: StrategyState,
  side: PositionSide,
  account: BotAccount,
  decision: Decision,
  signals: Signals,
  intents: StrategyIntent[],
): Result {
  const { definition } = bound.compiled;
  const { budget } = bound.params;
  const block = protectionBlock(definition.protections, state.protections, account, budget, decision.now);
  if (block !== null) return blocked(state, intents, signals, block, null);
  const base = compareDecimals(account.equity, budget) < 0 ? account.equity : budget;
  const result = openTicket(bound.orders, decision, side, base);
  if (!result.ok) return blocked(state, intents, signals, result.reason, result.detail);
  const all: StrategyIntent[] = [
    ...intents,
    { kind: 'open', side, ticket: result.ticket, leverage: bound.orders.leverage },
  ];
  const protections = withOrders(state.protections, decision.now, 1);
  return { state: { ...state, protections, trail: trailOf(all) }, intents: all, blocked: null, signals };
}

/** While a position is open: close it on its exit, reverse it on the other side's entry, or follow the ATR. */
function hold(
  bound: Bound,
  state: StrategyState,
  side: PositionSide,
  account: BotAccount,
  decision: Decision,
  signals: Signals,
): Result {
  const exit = side === 'long' ? signals.exitLong : signals.exitShort;
  const opposite: PositionSide = side === 'long' ? 'short' : 'long';
  const reverse = entryFor(bound, signals, opposite);
  if (!exit && !reverse) return follow(bound, state, decision, signals);
  const close = closeIntent(bound.orders, decision, account.position);
  if (close === null) return quiet(state, signals);
  const intents: StrategyIntent[] = [{ kind: 'close', intent: close, reason: reverse ? 'reverse' : 'exit' }];
  const closed: StrategyState = { ...state, trail: null, protections: withOrders(state.protections, decision.now, 1) };
  if (!reverse) return { state: closed, intents, blocked: null, signals };
  return open(bound, closed, opposite, account, decision, signals, intents);
}

/** A trailing in indicator multiples: its distance again at each bar, when it changed. */
function follow(bound: Bound, state: StrategyState, decision: Decision, signals: Signals): Result {
  const config = bound.compiled.definition.exits.trailing;
  if (config === undefined || 'bps' in config.distance) return quiet(state, signals);
  const distance = trailDistance(bound.orders, decision, config.distance);
  if (distance?.unit !== 'price' || distance.value === state.trail) return quiet(state, signals);
  return { state: { ...state, trail: distance.value }, intents: [{ kind: 'trail', distance }], blocked: null, signals };
}

function decide(bound: Bound, state: StrategyState, account: BotAccount, decision: Decision, signals: Signals): Result {
  const held = compareDecimals(account.position, ZERO);
  if (held !== 0) return hold(bound, state, held > 0 ? 'long' : 'short', account, decision, signals);
  const flat: StrategyState = state.trail === null ? state : { ...state, trail: null };
  if (entryFor(bound, signals, 'long')) return open(bound, flat, 'long', account, decision, signals, []);
  if (entryFor(bound, signals, 'short')) return open(bound, flat, 'short', account, decision, signals, []);
  return quiet(flat, signals);
}

function pick(values: Readonly<Record<string, number | null>>, keys: readonly string[]): Record<string, number | null> {
  return Object.fromEntries(keys.map((key) => [key, values[key] ?? null]));
}

function onBar(bound: Bound, state: StrategyState, event: Extract<StrategyEvent, { kind: 'bar' }>): Result {
  const { bar, account, regimes, btcSwings } = event;
  checkTime(bound, state, bar.time);
  const { compiled } = bound;
  const { series, values } = advance(compiled, state.series, bar);
  const snapshot = pick(values, compiled.keys);
  const ready = compiled.keys.every((key) => snapshot[key] !== null);
  const counters = ready ? [...state.counters] : state.counters.map(() => 0);
  const signals = ready
    ? signalsOf(bound, { values: snapshot, previous: state.previous, regimes, btcSwings }, counters)
    : NO_SIGNALS;
  const next: StrategyState = { ...state, lastBar: bar.time, series, previous: snapshot, counters };
  if (!ready) return quiet(next);
  const price = event.price ?? decimalFromNumber(bar.close);
  const decision: Decision = { price, values: snapshot, now: bar.time + bound.barMs };
  return decide(bound, next, account, decision, signals);
}

/**
 * Binds a compiled strategy to one bot: its parameters (already checked with `parseBotParams`) and
 * its market. The leverage is the risk level's, within the market's.
 */
export function bindStrategy(compiled: CompiledStrategy, setup: BotSetup): BotStrategy {
  checkSetup(compiled, setup);
  const { definition } = compiled;
  const level = definition.params.risk.levels[setup.params.risk];
  const orders: BotOrders = {
    compiled,
    params: setup.params,
    instrument: setup.instrument,
    bot: setup.bot,
    leverage: Math.min(level.leverage, setup.instrument.maxLeverage),
    sizeFactor: decimalFromNumber(level.sizeFactor),
  };
  const bound: Bound = { compiled, params: setup.params, orders, barMs: timeframeMs(definition.timeframe) };
  return {
    compiled,
    params: setup.params,
    init: () => ({
      lastBar: null,
      series: initialSeries(compiled),
      previous: {},
      counters: Array.from({ length: compiled.counters }, () => 0),
      trail: null,
      protections: NEW_PROTECTIONS,
    }),
    step: (state, event) => {
      if (event.kind === 'bar') return onBar(bound, state, event);
      const protections = afterClose(definition.protections, state.protections, event.result, event.at, bound.barMs);
      return quiet({ ...state, protections });
    },
  };
}
