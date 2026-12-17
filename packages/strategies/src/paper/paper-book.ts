import {
  addDecimals,
  decimal,
  multiplyDecimals,
  subtractDecimals,
  type DecimalString,
  type Instrument,
} from '@defigents/core';
import type { CostModel } from '../backtest/costs.ts';
import {
  closeAtMarket,
  executeIntent,
  triggeredExits,
  type FillAt,
  type IntentOutcome,
} from '../backtest/execution.ts';
import type { BacktestCandle } from '../backtest/history.ts';
import { BotLedger, newLedger, type BotTrade, type LedgerState } from '../backtest/ledger.ts';
import { afterCandle, type ExitReason } from '../backtest/position.ts';
import type { BotAccount, PositionSide, StrategyIntent } from '../strategy/events.ts';

/**
 * The books of a paper bot (ADR 0042: "il motore vero, con un esecutore simulato sugli stessi flussi
 * live"). The bot decides on the real closed candles; its orders fill at the live price with the
 * backtest's fees and slippage, and its exits trigger on the live prices. The funding is accrued at
 * each hour on the position held then, and paid once the venue has published that hour's rate.
 * Everything is plain JSON, saved by the engine and resumed after a restart.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** An hour whose rate does not come within this is given up (counted, not paid). */
const FUNDING_GIVE_UP_MS = DAY;
/** At most this many missed hours are accrued at once (after a long stop of the engine). */
const MAX_ACCRUED_HOURS = 24;

/** An hour of funding owed by the position held at its end, waiting for the rate. */
export interface FundingAccrual {
  /** Start of the hour the rate accrued over. */
  readonly hour: number;
  /** Size × price when it was accrued. */
  readonly value: DecimalString;
  readonly side: PositionSide;
  /** The position it belongs to (its opening time). */
  readonly openedAt: number;
}

export interface PaperState {
  readonly ledger: LedgerState;
  /** The UTC day (days since 1970) whose start `dayStartEquity` is. */
  day: number | null;
  dayStartEquity: DecimalString;
  /** Start of the last hour accrued: the next one is due one hour after its end. */
  fundedHour: number;
  accruals: FundingAccrual[];
  /** Market orders past their worst price. */
  unfilled: number;
  /** Hours of funding given up for want of a rate. */
  fundingMissing: number;
}

export interface PaperSetup {
  readonly budget: DecimalString;
  readonly costs: CostModel;
  readonly instrument: Instrument;
}

/** A price as a candle of one point: what an exit checks against, live. */
export function pointCandle(price: DecimalString, at: number, volume: DecimalString): BacktestCandle {
  return { start: new Date(at), open: price, high: price, low: price, close: price, volume, source: 'hyperliquid' };
}

/** A new paper bot's books, starting at `at` with its whole budget. */
export function newPaperState(budget: DecimalString, at: number): PaperState {
  return {
    ledger: newLedger(budget),
    day: null,
    dayStartEquity: budget,
    fundedHour: Math.floor(at / HOUR) * HOUR - HOUR,
    accruals: [],
    unfilled: 0,
    fundingMissing: 0,
  };
}

export class PaperBook {
  readonly #state: PaperState;
  readonly #setup: PaperSetup;
  readonly #ledger: BotLedger;

  /** Works on `state` in place. */
  constructor(state: PaperState, setup: PaperSetup) {
    this.#state = state;
    this.#setup = setup;
    this.#ledger = new BotLedger(state.ledger, setup.costs, setup.instrument);
  }

  get ledger(): BotLedger {
    return this.#ledger;
  }

  get state(): PaperState {
    return this.#state;
  }

  /** The bot's figures for its step at `at`, the open position marked at `mark`. */
  account(mark: DecimalString, at: number): BotAccount {
    const equity = this.#ledger.equity(mark);
    const day = Math.floor(at / DAY);
    if (day !== this.#state.day) {
      this.#state.day = day;
      this.#state.dayStartEquity = equity;
    }
    return {
      position: this.#ledger.signedSize(),
      equity,
      resultToday: subtractDecimals(equity, this.#state.dayStartEquity),
      resultTotal: subtractDecimals(equity, this.#setup.budget),
    };
  }

  /** Carries out the intents of a step at the live price. */
  execute(intents: readonly StrategyIntent[], fill: FillAt): IntentOutcome[] {
    return intents.map((intent) => {
      const outcome = executeIntent(this.#ledger, this.#setup.costs, intent, fill);
      if (outcome.kind === 'unfilled') this.#state.unfilled += 1;
      return outcome;
    });
  }

  /**
   * A live price: a time exit that is due closes at it, then the stop, the liquidation and the take
   * profits it reached; then the trailing and the break-even follow it. `slippage` is the bot's last
   * closed candle (its volume and range set the slippage).
   */
  tick(price: DecimalString, at: number, slippage: BacktestCandle): BotTrade | null {
    const position = this.#ledger.position;
    if (position === null) return null;
    const fill: FillAt = { reference: price, candle: slippage, at, phase: position.phase };
    if (position.closeAt !== null && position.closeAt <= at) return this.closeAll('time', fill);
    const point = pointCandle(price, at, slippage.volume);
    const trade = triggeredExits(this.#ledger, this.#setup.costs, this.#setup.instrument, point, slippage, at);
    const open = this.#ledger.position;
    if (open !== null) afterCandle(open, point, this.#setup.instrument);
    return trade;
  }

  /**
   * A candle the engine did not watch live (it was stopped): its exits on its high and low, as in a
   * backtest, then the trailing and the break-even follow it.
   */
  candle(candle: BacktestCandle): BotTrade | null {
    const position = this.#ledger.position;
    if (position === null) return null;
    const start = candle.start.getTime();
    const fill: FillAt = { reference: candle.open, candle, at: start, phase: position.phase };
    if (position.closeAt !== null && position.closeAt <= start) return this.closeAll('time', fill);
    const trade = triggeredExits(this.#ledger, this.#setup.costs, this.#setup.instrument, candle, candle, start);
    const open = this.#ledger.position;
    if (open !== null) afterCandle(open, candle, this.#setup.instrument);
    return trade;
  }

  /** Closes the whole position at market (a time exit, a stopped bot). */
  closeAll(reason: ExitReason, fill: FillAt): BotTrade | null {
    return closeAtMarket(this.#ledger, this.#setup.costs, reason, fill);
  }

  /**
   * The hours that ended since the last one accrued owe their funding on the position held now,
   * valued at `mark`: the venue pays at the end of each hour on the position held at that moment,
   * so an hour that ended before the position opened owes nothing. True when an hour was accrued.
   */
  accrue(mark: DecimalString, at: number): boolean {
    const lastEnded = Math.floor(at / HOUR) * HOUR - HOUR;
    if (lastEnded <= this.#state.fundedHour) return false;
    const position = this.#ledger.position;
    const since = this.#state.fundedHour + HOUR;
    this.#state.fundedHour = lastEnded;
    if (position === null) return false;
    const held = Math.ceil((position.openedAt - HOUR) / HOUR) * HOUR;
    const first = Math.max(since, held, lastEnded - (MAX_ACCRUED_HOURS - 1) * HOUR);
    if (first > lastEnded) return false;
    const value = multiplyDecimals(position.size, mark);
    for (let hour = first; hour <= lastEnded; hour += HOUR) {
      this.#state.accruals.push({ hour, value, side: position.side, openedAt: position.openedAt });
    }
    return true;
  }

  /** The first hour still waiting for its rate, or null. */
  firstOwedHour(): number | null {
    const hours = this.#state.accruals.map((a) => a.hour);
    return hours.length === 0 ? null : Math.min(...hours);
  }

  /**
   * Pays the accrued hours whose rate is known; an hour still without one a day later is given up.
   * Returns the funding paid (negative when received).
   */
  charge(rates: ReadonlyMap<number, DecimalString>, now: number): DecimalString {
    let paid = decimal('0');
    const waiting: FundingAccrual[] = [];
    for (const accrual of this.#state.accruals) {
      const rate = rates.get(accrual.hour);
      if (rate !== undefined) {
        const own = this.#ledger.position?.openedAt === accrual.openedAt;
        paid = addDecimals(paid, this.#ledger.payFunding(accrual.value, rate, accrual.side, own));
      } else if (now - (accrual.hour + HOUR) > FUNDING_GIVE_UP_MS) {
        this.#state.fundingMissing += 1;
      } else {
        waiting.push(accrual);
      }
    }
    this.#state.accruals = waiting;
    return paid;
  }
}
