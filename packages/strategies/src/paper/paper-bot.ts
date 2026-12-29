import type { DecimalString } from '@defigents/core';
import type { FillAt, IntentOutcome } from '../backtest/execution.ts';
import type { BacktestCandle } from '../backtest/history.ts';
import type { BotTrade } from '../backtest/ledger.ts';
import type { ExitReason } from '../backtest/position.ts';
import type { MarketReadings } from '../conditions/condition.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { barOf } from '../indicators/bar.ts';
import type { StepResult, StrategyIntent } from '../strategy/events.ts';
import type { BotStrategy, StrategyState } from '../strategy/step.ts';
import { newPaperState, PaperBook, type PaperSetup, type PaperState } from './paper-book.ts';

/**
 * A bot in paper (Agents 4-6): its strategy's state and its simulated books, stepped by the engine.
 * The engine brings the closed candles, the live prices and the funding rates; this decides and
 * keeps the books, without I/O or clock, so it is tested like the backtest.
 */

export interface PaperBotState {
  readonly strategy: StrategyState;
  readonly book: PaperState;
  /** Net results of positions closed since the last bar: the strategy hears of them at the next one. */
  readonly closed: readonly DecimalString[];
}

export interface PaperBotSetup extends PaperSetup {
  readonly strategy: BotStrategy;
}

export interface BarInput extends MarketReadings {
  readonly candle: BacktestCandle;
  /**
   * The engine did not follow the prices during this candle (it was stopped): its exits are checked
   * on its high and low first.
   */
  readonly unwatched: boolean;
  /** The price now where the bot trades, when the candles are another venue's (`StrategyEvent`). */
  readonly price?: DecimalString | null | undefined;
}

export interface BarOutcome {
  readonly step: StepResult<StrategyState>;
  /** Positions the candle's own exits closed (an unwatched candle). */
  readonly trades: readonly BotTrade[];
}

export interface ExecuteOutcome {
  readonly outcomes: readonly IntentOutcome[];
  readonly trades: readonly BotTrade[];
}

export function newPaperBot(strategy: BotStrategy, budget: DecimalString, at: number): PaperBotState {
  return { strategy: strategy.init(), book: newPaperState(budget, at), closed: [] };
}

export class PaperBot {
  readonly #setup: PaperBotSetup;
  readonly #book: PaperBook;
  #strategy: StrategyState;
  #closed: DecimalString[];

  /** Resumes from `state`; it is not changed (read the new one from `state()`). */
  constructor(state: PaperBotState, setup: PaperBotSetup) {
    const copy = structuredClone(state);
    this.#setup = setup;
    this.#book = new PaperBook(copy.book, setup);
    this.#strategy = copy.strategy;
    this.#closed = [...copy.closed];
  }

  state(): PaperBotState {
    return structuredClone({ strategy: this.#strategy, book: this.#book.state, closed: this.#closed });
  }

  get book(): PaperBook {
    return this.#book;
  }

  /** When the last bar the strategy saw started, or null before the first. */
  lastBar(): number | null {
    return this.#strategy.lastBar;
  }

  /**
   * A closed candle of the strategy's timeframe: an unwatched candle's exits first, then the
   * positions closed since the last bar, then the strategy's step at the close.
   */
  bar(input: BarInput): BarOutcome {
    const { candle, regimes, btcSwings, price } = input;
    const trades: BotTrade[] = [];
    if (input.unwatched) this.#record(this.#book.candle(candle), trades);
    const barMs = timeframeMs(this.#setup.strategy.compiled.definition.timeframe);
    const at = candle.start.getTime() + barMs;
    const { strategy } = this.#setup;
    for (const result of this.#closed) {
      this.#strategy = strategy.step(this.#strategy, { kind: 'position-closed', at, result }).state;
    }
    this.#closed = [];
    const account = this.#book.account(price ?? candle.close, at);
    const step = strategy.step(this.#strategy, {
      kind: 'bar',
      bar: barOf(candle),
      regimes,
      btcSwings,
      account,
      price,
    });
    this.#strategy = step.state;
    return { step, trades };
  }

  /** Carries out intents the risk engine let through, at the live price. */
  execute(intents: readonly StrategyIntent[], fill: FillAt): ExecuteOutcome {
    const outcomes = this.#book.execute(intents, fill);
    const trades: BotTrade[] = [];
    for (const outcome of outcomes) if (outcome.kind === 'closed') this.#record(outcome.trade, trades);
    return { outcomes, trades };
  }

  /** A live price: the exits it triggers. */
  tick(price: DecimalString, at: number, slippage: BacktestCandle): BotTrade | null {
    const trades: BotTrade[] = [];
    this.#record(this.#book.tick(price, at, slippage), trades);
    return trades[0] ?? null;
  }

  /** Closes the position at market (the bot stopped). */
  closeAll(reason: ExitReason, fill: FillAt): BotTrade | null {
    const trades: BotTrade[] = [];
    this.#record(this.#book.closeAll(reason, fill), trades);
    return trades[0] ?? null;
  }

  #record(trade: BotTrade | null, into: BotTrade[]): void {
    if (trade === null) return;
    this.#closed.push(trade.net);
    into.push(trade);
  }
}
