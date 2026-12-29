import {
  addDecimals,
  decimal,
  marketTrips,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
  sumDecimals,
  type ClosedPosition,
  type DecimalString,
  type HistoryFill,
  type HistoryFunding,
  type OpenTrip,
} from '@defigents/core';
import type { BacktestCandle, Phase } from '../backtest/history.ts';
import type { BotTrade } from '../backtest/ledger.ts';
import type { ExitReason } from '../backtest/position.ts';
import type { MarketReadings } from '../conditions/condition.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { barOf } from '../indicators/bar.ts';
import type { BotAccount, StepResult } from '../strategy/events.ts';
import type { BotStrategy, StrategyState } from '../strategy/step.ts';

/**
 * A live bot (Agents 4-7): its strategy's state, and its books read from the venue's fills. The
 * wallet serves this bot alone, so every fill on its market since it started is the bot's: the
 * position, what it made and the trades it closed are rebuilt from them each round (the chain is the
 * truth), with the profit the venue booked, the fees it charged and the funding it paid. Without I/O
 * or clock, like the paper bot.
 */

const DAY = 86_400_000;
const ZERO = decimal('0');
/** Closes remembered by their order, for the reason of the trade they end. */
const CLOSES_KEPT = 20;

export interface LiveBotState {
  readonly strategy: StrategyState;
  /** Net results of positions closed since the last bar: the strategy hears of them at the next one. */
  readonly closed: readonly DecimalString[];
  /** When the last trade recorded closed (ms): those that close later are new. */
  readonly recordedUntil: number;
  /** The UTC day (days since 1970) whose start `dayStartEquity` is. */
  readonly day: number | null;
  readonly dayStartEquity: DecimalString;
  /** The closes the bot placed, by order id, and why. */
  readonly closes: Readonly<Record<string, ExitReason>>;
  /** When the last position told as opened opened (ms). */
  readonly openSeen: number;
  /** A stopped bot whose orders the engine cancelled (and position closed, when asked): done. */
  readonly finished: boolean;
}

/** The bot's fills and funding on its market since it started. */
export interface LiveFacts {
  readonly fills: readonly HistoryFill[];
  readonly funding: readonly HistoryFunding[];
}

export interface LiveBook {
  /** Trades closed, oldest first. */
  readonly closed: readonly ClosedPosition[];
  readonly open: OpenTrip | null;
  /** The budget plus what the closed trades made, after fees and funding. */
  readonly cash: DecimalString;
}

export function liveBook(budget: DecimalString, facts: LiveFacts): LiveBook {
  const { closed, open } = marketTrips(facts.fills, facts.funding);
  return { closed, open, cash: addDecimals(budget, sumDecimals(closed.map((c) => c.net))) };
}

/** Signed size held: positive long, negative short, zero flat. */
export function bookSize(book: LiveBook): DecimalString {
  const { open } = book;
  if (open === null) return ZERO;
  return open.side === 'long' ? open.size : negateDecimal(open.size);
}

/** Cash plus the open position at `mark` (its entry when there is no price), its costs counted. */
export function bookEquity(book: LiveBook, mark: DecimalString | null): DecimalString {
  const { open } = book;
  if (open === null) return book.cash;
  const move = subtractDecimals(mark ?? open.entryPrice, open.entryPrice);
  const unrealised = multiplyDecimals(bookSize(book), move);
  const costs = subtractDecimals(open.funding, open.fees);
  return addDecimals(book.cash, addDecimals(open.pnl, addDecimals(costs, unrealised)));
}

export function newLiveBot(strategy: BotStrategy, budget: DecimalString, at: number): LiveBotState {
  return {
    strategy: strategy.init(),
    closed: [],
    recordedUntil: at,
    day: null,
    dayStartEquity: budget,
    closes: {},
    openSeen: at,
    finished: false,
  };
}

export interface LiveBotSetup {
  readonly strategy: BotStrategy;
  readonly budget: DecimalString;
}

/** Why a closed trip ended and in which phase it opened: the engine knows the orders and the regimes. */
export interface TradeLabels {
  readonly reasonOf: (closed: ClosedPosition, closes: Readonly<Record<string, ExitReason>>) => ExitReason;
  readonly phaseOf: (openedAt: number) => Phase;
}

export function tradeOf(closed: ClosedPosition, reason: ExitReason, phase: Phase): BotTrade {
  return {
    side: closed.side,
    openedAt: closed.openedAt.getTime(),
    closedAt: closed.closedAt.getTime(),
    size: closed.size,
    entryPrice: closed.entryPrice,
    exitPrice: closed.exitPrice,
    gross: closed.pnl,
    fees: closed.fees,
    // A trade's funding is what it paid; the venue's, what it received.
    funding: negateDecimal(closed.funding),
    net: closed.net,
    reason,
    phase,
  };
}

export class LiveBot {
  readonly #setup: LiveBotSetup;
  #state: LiveBotState;

  /** Resumes from `state`; it is not changed (read the new one from `state()`). */
  constructor(state: LiveBotState, setup: LiveBotSetup) {
    this.#state = structuredClone(state);
    this.#setup = setup;
  }

  state(): LiveBotState {
    return structuredClone(this.#state);
  }

  /** When the last bar the strategy saw started, or null before the first. */
  lastBar(): number | null {
    return this.#state.strategy.lastBar;
  }

  /** The trades that closed since the last round, as the bot's; the strategy hears of them at the next bar. */
  record(book: LiveBook, labels: TradeLabels): BotTrade[] {
    const fresh = book.closed.filter((c) => c.closedAt.getTime() > this.#state.recordedUntil);
    if (fresh.length === 0) return [];
    const trades = fresh.map((c) =>
      tradeOf(c, labels.reasonOf(c, this.#state.closes), labels.phaseOf(c.openedAt.getTime())),
    );
    const last = fresh.at(-1)?.closedAt.getTime() ?? this.#state.recordedUntil;
    this.#state = {
      ...this.#state,
      closed: [...this.#state.closed, ...trades.map((t) => t.net)],
      recordedUntil: last,
    };
    return trades;
  }

  /** The bot's figures at `at`, its day starting at the first look of each UTC day. */
  account(book: LiveBook, mark: DecimalString | null, at: number): BotAccount {
    const equity = bookEquity(book, mark);
    const day = Math.floor(at / DAY);
    if (day !== this.#state.day) this.#state = { ...this.#state, day, dayStartEquity: equity };
    return {
      position: bookSize(book),
      equity,
      resultToday: subtractDecimals(equity, this.#state.dayStartEquity),
      resultTotal: subtractDecimals(equity, this.#setup.budget),
    };
  }

  /**
   * A closed candle of the strategy's timeframe: the positions closed since the last bar, then the
   * step. `price` is the one now where the bot trades, when the candles are another venue's.
   */
  bar(
    candle: BacktestCandle,
    { regimes, btcSwings }: MarketReadings,
    account: BotAccount,
    price?: DecimalString | null,
  ): StepResult<StrategyState> {
    const { strategy } = this.#setup;
    const at = candle.start.getTime() + timeframeMs(strategy.compiled.definition.timeframe);
    let state = this.#state.strategy;
    for (const result of this.#state.closed)
      state = strategy.step(state, { kind: 'position-closed', at, result }).state;
    const step = strategy.step(state, {
      kind: 'bar',
      bar: barOf(candle),
      regimes,
      btcSwings,
      account,
      price,
    });
    this.#state = { ...this.#state, strategy: step.state, closed: [] };
    return step;
  }

  /** The position opened since the last look, once. */
  newlyOpened(book: LiveBook): OpenTrip | null {
    const { open } = book;
    if (open === null || open.openedAt.getTime() <= this.#state.openSeen) return null;
    this.#state = { ...this.#state, openSeen: open.openedAt.getTime() };
    return open;
  }

  get finished(): boolean {
    return this.#state.finished;
  }

  /** The engine is done stopping it. */
  finish(): void {
    this.#state = { ...this.#state, finished: true };
  }

  /** A close the bot placed, and why: the trade it ends will say so. */
  noteClose(orderId: string, reason: ExitReason): void {
    const kept = Object.entries(this.#state.closes).slice(-(CLOSES_KEPT - 1));
    this.#state = { ...this.#state, closes: { ...Object.fromEntries(kept), [orderId]: reason } };
  }
}
