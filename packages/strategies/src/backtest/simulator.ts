import {
  multiplyDecimals,
  regimeAt,
  subtractDecimals,
  type CandleSource,
  type DecimalString,
  type Instrument,
  type RegimePoint,
} from '@defigents/core';
import { barOf } from '../indicators/bar.ts';
import type { EntryBlock, StrategyIntent } from '../strategy/events.ts';
import type { BotStrategy, StrategyState } from '../strategy/step.ts';
import type { CostModel } from './costs.ts';
import { closeAtMarket, executeIntent, triggeredExits, type FillAt } from './execution.ts';
import type { BacktestCandle, Phase } from './history.ts';
import { BotLedger, newLedger, type BotTrade } from './ledger.ts';
import { afterCandle } from './position.ts';

/**
 * The simulated executor of a backtest (ADR 0042, ADR 0044): the strategy step runs bar by bar as it
 * does live, and what it asks at the close of a bar fills at the open of the next one, never at the
 * price that decided. Every fill pays the taker fee and a slippage; an open position pays or
 * receives the funding of each hour; its exits trigger on the candles' highs and lows.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** A closed position of the backtest. */
export type BacktestTrade = BotTrade;

/** One traded candle: the bot's equity at its close, and whether it held a position in it. */
export interface BarRecord {
  readonly start: number;
  readonly equity: DecimalString;
  readonly held: boolean;
  readonly phase: Phase;
  readonly source: CandleSource;
}

export interface SimulationInput {
  readonly strategy: BotStrategy;
  readonly instrument: Instrument;
  readonly costs: CostModel;
  /** Candles of the strategy's timeframe, oldest first: those before `from` only warm it up. */
  readonly candles: readonly BacktestCandle[];
  /** Funding rate of each hour (keyed by the hour's start). */
  readonly funding: ReadonlyMap<number, DecimalString>;
  readonly regimes: { readonly market: readonly RegimePoint[]; readonly btc: readonly RegimePoint[] };
  /** The first candle traded and the end of the period (excluded), as candle starts. */
  readonly from: number;
  readonly to: number;
}

export interface SimulationResult {
  readonly startEquity: DecimalString;
  readonly endEquity: DecimalString;
  readonly bars: readonly BarRecord[];
  readonly trades: readonly BacktestTrade[];
  readonly fees: DecimalString;
  readonly funding: DecimalString;
  /** Market orders that would have filled past their worst price (an IOC that does not fill). */
  readonly unfilled: number;
  /** Hours a position paid funding for, and hours it held one with no rate known (counted as zero). */
  readonly fundingHours: number;
  readonly fundingMissing: number;
  /** Entry signals the strategy held back, by reason. */
  readonly blocked: Readonly<Partial<Record<EntryBlock, number>>>;
}

class Simulation {
  readonly #input: SimulationInput;
  readonly #budget: DecimalString;
  readonly #barMs: number;
  readonly #ledger: BotLedger;
  #state: StrategyState;
  #pending: readonly StrategyIntent[] = [];
  #closed: DecimalString[] = [];
  #day = -1;
  #dayStartEquity: DecimalString;
  readonly #trades: BacktestTrade[] = [];
  readonly #bars: BarRecord[] = [];
  readonly #blocked: Partial<Record<EntryBlock, number>> = {};
  #unfilled = 0;
  #fundingHours = 0;
  #fundingMissing = 0;

  constructor(input: SimulationInput, barMs: number) {
    this.#input = input;
    this.#barMs = barMs;
    this.#budget = input.strategy.params.budget;
    this.#state = input.strategy.init();
    this.#ledger = new BotLedger(newLedger(this.#budget), input.costs, input.instrument);
    this.#dayStartEquity = this.#budget;
  }

  run(): SimulationResult {
    const { candles, from, to } = this.#input;
    let last: BacktestCandle | undefined;
    for (const candle of candles) {
      const start = candle.start.getTime();
      if (start >= to) break;
      if (start < from) {
        this.#decide(candle, start + this.#barMs >= from);
        continue;
      }
      this.#trade(candle);
      last = candle;
    }
    if (last !== undefined) this.#closeAtEnd(last);
    return this.#result();
  }

  #trade(candle: BacktestCandle): void {
    const start = candle.start.getTime();
    this.#timeExit(candle);
    this.#executePending(candle);
    const held = this.#ledger.position !== null;
    this.#chargeFunding(candle);
    this.#record(triggeredExits(this.#ledger, this.#input.costs, this.#input.instrument, candle, candle, start));
    const position = this.#ledger.position;
    if (position !== null) afterCandle(position, candle, this.#input.instrument);
    this.#bars.push({
      start,
      equity: this.#ledger.equity(candle.close),
      held,
      phase: this.#phaseAt(start),
      source: candle.source,
    });
    this.#decide(candle, true);
  }

  /** The step at the candle's close: first the positions that closed in it, then the bar. */
  #decide(candle: BacktestCandle, keep: boolean): void {
    const { strategy, regimes } = this.#input;
    const at = candle.start.getTime() + this.#barMs;
    for (const result of this.#closed) {
      this.#state = strategy.step(this.#state, { kind: 'position-closed', at, result }).state;
    }
    this.#closed = [];
    const equity = this.#ledger.equity(candle.close);
    const day = Math.floor(at / DAY);
    if (day !== this.#day) {
      this.#day = day;
      this.#dayStartEquity = equity;
    }
    const step = strategy.step(this.#state, {
      kind: 'bar',
      bar: barOf(candle),
      regimes: { market: regimeAt(regimes.market, at), btc: regimeAt(regimes.btc, at) },
      account: {
        position: this.#ledger.signedSize(),
        equity,
        resultToday: subtractDecimals(equity, this.#dayStartEquity),
        resultTotal: subtractDecimals(equity, this.#budget),
      },
    });
    this.#state = step.state;
    if (!keep) return;
    if (step.blocked !== null) {
      const { reason } = step.blocked;
      this.#blocked[reason] = (this.#blocked[reason] ?? 0) + 1;
    }
    this.#pending = step.intents;
  }

  /** Fills at the candle's open, at the candle's start. */
  #openOf(candle: BacktestCandle): FillAt {
    const start = candle.start.getTime();
    return { reference: candle.open, candle, at: start, phase: this.#phaseAt(start) };
  }

  #executePending(candle: BacktestCandle): void {
    const pending = this.#pending;
    this.#pending = [];
    for (const intent of pending) {
      const outcome = executeIntent(this.#ledger, this.#input.costs, intent, this.#openOf(candle));
      if (outcome.kind === 'unfilled') this.#unfilled += 1;
      if (outcome.kind === 'closed') this.#record(outcome.trade);
    }
  }

  /** A time exit closes at market at the open of the candle it falls in. */
  #timeExit(candle: BacktestCandle): void {
    const closeAt = this.#ledger.position?.closeAt ?? null;
    if (closeAt === null || closeAt > candle.start.getTime()) return;
    this.#record(closeAtMarket(this.#ledger, this.#input.costs, 'time', this.#openOf(candle)));
  }

  /** Each hour of the candle, the position held at its open pays (or receives) that hour's funding. */
  #chargeFunding(candle: BacktestCandle): void {
    const position = this.#ledger.position;
    if (position === null) return;
    const value = multiplyDecimals(position.size, candle.open);
    const start = candle.start.getTime();
    for (let hour = start; hour < start + this.#barMs; hour += HOUR) {
      const rate = this.#input.funding.get(hour);
      if (rate === undefined) {
        this.#fundingMissing += 1;
        continue;
      }
      this.#ledger.payFunding(value, rate, position.side);
      this.#fundingHours += 1;
    }
  }

  #record(trade: BotTrade | null): void {
    if (trade === null) return;
    this.#trades.push(trade);
    this.#closed.push(trade.net);
  }

  /** What is still open at the end closes at the last close, with its costs. */
  #closeAtEnd(candle: BacktestCandle): void {
    if (this.#ledger.position === null) return;
    const fill: FillAt = { ...this.#openOf(candle), reference: candle.close };
    this.#record(closeAtMarket(this.#ledger, this.#input.costs, 'end', fill));
    const last = this.#bars.pop();
    if (last !== undefined) this.#bars.push({ ...last, equity: this.#ledger.cash });
  }

  #phaseAt(time: number): Phase {
    return regimeAt(this.#input.regimes.market, time) ?? 'unknown';
  }

  #result(): SimulationResult {
    return {
      startEquity: this.#budget,
      endEquity: this.#ledger.cash,
      bars: this.#bars,
      trades: this.#trades,
      fees: this.#ledger.fees,
      funding: this.#ledger.funding,
      unfilled: this.#unfilled,
      fundingHours: this.#fundingHours,
      fundingMissing: this.#fundingMissing,
      blocked: this.#blocked,
    };
  }
}

/** Runs the strategy over the candles and gives what the bot would have done, with its costs. */
export function simulate(input: SimulationInput, barMs: number): SimulationResult {
  return new Simulation(input, barMs).run();
}
