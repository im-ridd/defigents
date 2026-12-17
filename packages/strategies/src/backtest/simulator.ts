import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  regimeAt,
  roundDecimal,
  subtractDecimals,
  type CandleSource,
  type DecimalString,
  type Instrument,
  type OrderIntent,
  type RegimePoint,
  type TrailDistance,
} from '@defigents/core';
import { barOf } from '../indicators/bar.ts';
import type { EntryBlock, StrategyIntent } from '../strategy/events.ts';
import type { BotStrategy, StrategyState } from '../strategy/step.ts';
import { fillPrice, PLACES, slippageBps, takerFee, withinWorst, type CostModel } from './costs.ts';
import type { BacktestCandle, Phase } from './history.ts';
import {
  afterCandle,
  exitSideOf,
  intrabarExits,
  openPosition,
  remainingTakeProfits,
  type ExitReason,
  type PlannedExit,
  type SimPosition,
} from './position.ts';

/**
 * The simulated executor of a backtest (ADR 0042, ADR 0044): the strategy step runs bar by bar as it
 * does live, and what it asks at the close of a bar fills at the open of the next one, never at the
 * price that decided. Every fill pays the taker fee and a slippage; an open position pays or
 * receives the funding of each hour; its exits trigger on the candles' highs and lows.
 */

const ZERO = decimal('0');
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** A closed position of the backtest. */
export interface BacktestTrade {
  readonly side: 'long' | 'short';
  /** Start of the candle it opened in, and of the one it closed in. */
  readonly openedAt: number;
  readonly closedAt: number;
  readonly size: DecimalString;
  readonly entryPrice: DecimalString;
  /** Average price of the exit fills. */
  readonly exitPrice: DecimalString;
  /** Result before costs, the costs, and the result after them. */
  readonly gross: DecimalString;
  readonly fees: DecimalString;
  readonly funding: DecimalString;
  readonly net: DecimalString;
  /** What closed the last part of it. */
  readonly reason: ExitReason;
  /** The market phase when it opened. */
  readonly phase: Phase;
}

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
  #state: StrategyState;
  #cash: DecimalString;
  #position: SimPosition | null = null;
  #pending: readonly StrategyIntent[] = [];
  #closed: DecimalString[] = [];
  #day = -1;
  #dayStartEquity: DecimalString;
  readonly #trades: BacktestTrade[] = [];
  readonly #bars: BarRecord[] = [];
  readonly #blocked: Partial<Record<EntryBlock, number>> = {};
  #fees = ZERO;
  #funding = ZERO;
  #unfilled = 0;
  #fundingHours = 0;
  #fundingMissing = 0;

  constructor(input: SimulationInput, barMs: number) {
    this.#input = input;
    this.#barMs = barMs;
    this.#budget = input.strategy.params.budget;
    this.#state = input.strategy.init();
    this.#cash = this.#budget;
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
    const held = this.#position !== null;
    this.#chargeFunding(candle);
    this.#intrabar(candle);
    const position = this.#position;
    if (position !== null) afterCandle(position, candle, this.#input.instrument);
    this.#bars.push({
      start,
      equity: this.#equity(candle.close),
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
    const equity = this.#equity(candle.close);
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
        position: this.#signedSize(),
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

  #executePending(candle: BacktestCandle): void {
    const pending = this.#pending;
    this.#pending = [];
    for (const intent of pending) {
      if (intent.kind === 'close') this.#marketClose(candle, intent.intent, intent.reason);
      else if (intent.kind === 'open') this.#marketOpen(candle, intent);
      else this.#retrail(intent.distance);
    }
  }

  #marketOpen(candle: BacktestCandle, intent: Extract<StrategyIntent, { kind: 'open' }>): void {
    const { entry } = intent.ticket;
    if (this.#position !== null || entry.type.kind !== 'market') {
      this.#unfilled += 1;
      return;
    }
    const price = fillPrice(candle.open, entry.side, slippageBps(this.#input.costs, candle, entry.size, false));
    if (!withinWorst(price, entry.type.worstPrice, entry.side)) {
      this.#unfilled += 1;
      return;
    }
    const fee = takerFee(this.#input.costs, entry.size, price);
    this.#pay(fee);
    const start = candle.start.getTime();
    this.#position = openPosition(this.#input.instrument, {
      side: intent.side,
      ticket: intent.ticket,
      leverage: intent.leverage,
      price,
      fee,
      at: start,
      phase: this.#phaseAt(start),
    });
  }

  #marketClose(candle: BacktestCandle, intent: OrderIntent, reason: ExitReason): void {
    const position = this.#position;
    if (position === null || intent.type.kind !== 'market') return;
    const size = smaller(intent.size, position.size);
    const price = fillPrice(candle.open, intent.side, slippageBps(this.#input.costs, candle, size, false));
    if (!withinWorst(price, intent.type.worstPrice, intent.side)) {
      this.#unfilled += 1;
      return;
    }
    this.#closePart(position, size, price, reason, candle);
  }

  #retrail(distance: TrailDistance): void {
    const trailing = this.#position?.trailing;
    if (trailing !== undefined && trailing !== null) trailing.distance = distance;
  }

  /** A time exit closes at market at the open of the candle it falls in. */
  #timeExit(candle: BacktestCandle): void {
    const position = this.#position;
    const closeAt = position?.closeAt ?? null;
    if (position === null || closeAt === null || closeAt > candle.start.getTime()) return;
    const side = exitSideOf(position.side);
    const price = fillPrice(candle.open, side, slippageBps(this.#input.costs, candle, position.size, false));
    this.#closePart(position, position.size, price, 'time', candle);
  }

  /** Each hour of the candle, the position held at its open pays (or receives) that hour's funding. */
  #chargeFunding(candle: BacktestCandle): void {
    const position = this.#position;
    if (position === null) return;
    const value = multiplyDecimals(position.size, candle.open);
    const start = candle.start.getTime();
    for (let hour = start; hour < start + this.#barMs; hour += HOUR) {
      const rate = this.#input.funding.get(hour);
      if (rate === undefined) {
        this.#fundingMissing += 1;
        continue;
      }
      const owed = roundDecimal(multiplyDecimals(value, rate), PLACES);
      const paid = position.side === 'long' ? owed : subtractDecimals(ZERO, owed);
      position.funding = addDecimals(position.funding, paid);
      this.#funding = addDecimals(this.#funding, paid);
      this.#cash = subtractDecimals(this.#cash, paid);
      this.#fundingHours += 1;
    }
  }

  #intrabar(candle: BacktestCandle): void {
    const position = this.#position;
    if (position === null) return;
    const { instrument, costs } = this.#input;
    const exits = intrabarExits(position, candle, instrument);
    const left = remainingTakeProfits(position, candle);
    for (const exit of exits) {
      if (this.#position !== position) break;
      if (exit.reason === 'liquidation') {
        this.#liquidate(position, exit, candle);
        break;
      }
      const size = smaller(exit.size, position.size);
      const side = exitSideOf(position.side);
      const price = fillPrice(exit.reference, side, slippageBps(costs, candle, size, exit.stop));
      this.#closePart(position, size, price, exit.reason, candle);
    }
    if (this.#position === position) position.takeProfits = left;
  }

  /** An isolated position liquidated loses its margin, whatever the price it is closed at. */
  #liquidate(position: SimPosition, exit: PlannedExit, candle: BacktestCandle): void {
    const margin = divideDecimals(
      multiplyDecimals(exit.size, position.entryPrice),
      decimal(String(position.leverage)),
      PLACES,
    );
    const loss = subtractDecimals(ZERO, margin ?? ZERO);
    this.#settle(position, exit.size, exit.reference, loss, ZERO);
    this.#finishIfFlat(position, 'liquidation', candle);
  }

  #closePart(
    position: SimPosition,
    size: DecimalString,
    price: DecimalString,
    reason: ExitReason,
    candle: BacktestCandle,
  ): void {
    const move =
      position.side === 'long'
        ? subtractDecimals(price, position.entryPrice)
        : subtractDecimals(position.entryPrice, price);
    const gross = roundDecimal(multiplyDecimals(size, move), PLACES);
    this.#settle(position, size, price, gross, takerFee(this.#input.costs, size, price));
    this.#finishIfFlat(position, reason, candle);
  }

  #settle(position: SimPosition, size: DecimalString, price: DecimalString, gross: DecimalString, fee: DecimalString) {
    position.size = subtractDecimals(position.size, size);
    position.gross = addDecimals(position.gross, gross);
    position.fees = addDecimals(position.fees, fee);
    position.exitValue = addDecimals(position.exitValue, multiplyDecimals(size, price));
    this.#cash = addDecimals(this.#cash, gross);
    this.#pay(fee);
  }

  #finishIfFlat(position: SimPosition, reason: ExitReason, candle: BacktestCandle): void {
    if (compareDecimals(position.size, ZERO) > 0) return;
    const sold = subtractDecimals(position.initialSize, position.size);
    const net = subtractDecimals(subtractDecimals(position.gross, position.fees), position.funding);
    this.#trades.push({
      side: position.side,
      openedAt: position.openedAt,
      closedAt: candle.start.getTime(),
      size: position.initialSize,
      entryPrice: position.entryPrice,
      exitPrice: divideDecimals(position.exitValue, sold, PLACES) ?? position.entryPrice,
      gross: position.gross,
      fees: position.fees,
      funding: position.funding,
      net,
      reason,
      phase: position.phase,
    });
    this.#closed.push(net);
    this.#position = null;
  }

  /** What is still open at the end closes at the last close, with its costs. */
  #closeAtEnd(candle: BacktestCandle): void {
    const position = this.#position;
    if (position === null) return;
    const side = exitSideOf(position.side);
    const price = fillPrice(candle.close, side, slippageBps(this.#input.costs, candle, position.size, false));
    this.#closePart(position, position.size, price, 'end', candle);
    const last = this.#bars.pop();
    if (last !== undefined) this.#bars.push({ ...last, equity: this.#cash });
  }

  #pay(fee: DecimalString): void {
    this.#cash = subtractDecimals(this.#cash, fee);
    this.#fees = addDecimals(this.#fees, fee);
  }

  #signedSize(): DecimalString {
    const position = this.#position;
    if (position === null) return ZERO;
    return position.side === 'long' ? position.size : subtractDecimals(ZERO, position.size);
  }

  /** Cash plus the open position marked at `mark`. */
  #equity(mark: DecimalString): DecimalString {
    const position = this.#position;
    if (position === null) return this.#cash;
    const move =
      position.side === 'long'
        ? subtractDecimals(mark, position.entryPrice)
        : subtractDecimals(position.entryPrice, mark);
    return roundDecimal(addDecimals(this.#cash, multiplyDecimals(position.size, move)), PLACES);
  }

  #phaseAt(time: number): Phase {
    return regimeAt(this.#input.regimes.market, time) ?? 'unknown';
  }

  #result(): SimulationResult {
    return {
      startEquity: this.#budget,
      endEquity: this.#cash,
      bars: this.#bars,
      trades: this.#trades,
      fees: this.#fees,
      funding: this.#funding,
      unfilled: this.#unfilled,
      fundingHours: this.#fundingHours,
      fundingMissing: this.#fundingMissing,
      blocked: this.#blocked,
    };
  }
}

function smaller(a: DecimalString, b: DecimalString): DecimalString {
  return compareDecimals(a, b) <= 0 ? a : b;
}

/** Runs the strategy over the candles and gives what the bot would have done, with its costs. */
export function simulate(input: SimulationInput, barMs: number): SimulationResult {
  return new Simulation(input, barMs).run();
}
