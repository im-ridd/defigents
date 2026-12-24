import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  subtractDecimals,
  type DecimalString,
  type Instrument,
  type TrailDistance,
} from '@defigents/core';
import { PLACES, takerFee, type CostModel } from './costs.ts';
import type { Phase } from './history.ts';
import {
  openPosition,
  setTrailDistance,
  type ExitReason,
  type OpenedAt,
  type PlannedExit,
  type SimPosition,
} from './position.ts';

/**
 * The books of one bot with simulated fills (ADR 0042, "contabilità per bot"): its cash, its open
 * position and what closed positions made after fees and funding. The backtest and the paper bot
 * keep the same books, so a strategy's result is worked out the same way in both. The state is
 * plain JSON: the paper bot saves it and resumes it after a restart.
 */

const ZERO = decimal('0');

export interface LedgerState {
  /** The budget plus every result realised so far, after fees and funding. */
  cash: DecimalString;
  position: SimPosition | null;
  /** Fees and funding paid since the start (funding negative when received). */
  fees: DecimalString;
  funding: DecimalString;
}

/** A closed position. */
export interface BotTrade {
  readonly side: 'long' | 'short';
  /** When it opened and when its last part closed (ms; candle starts in a backtest). */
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

export function newLedger(budget: DecimalString): LedgerState {
  return { cash: budget, position: null, fees: ZERO, funding: ZERO };
}

export class BotLedger {
  readonly #state: LedgerState;
  readonly #costs: CostModel;
  readonly #instrument: Instrument;

  /** Works on `state` in place. */
  constructor(state: LedgerState, costs: CostModel, instrument: Instrument) {
    this.#state = state;
    this.#costs = costs;
    this.#instrument = instrument;
  }

  get position(): SimPosition | null {
    return this.#state.position;
  }

  get cash(): DecimalString {
    return this.#state.cash;
  }

  get fees(): DecimalString {
    return this.#state.fees;
  }

  get funding(): DecimalString {
    return this.#state.funding;
  }

  /** Opens a position filled at `opened.price`: the entry's taker fee is paid now. */
  open(opened: Omit<OpenedAt, 'fee'>): SimPosition {
    const fee = takerFee(this.#costs, opened.ticket.entry.size, opened.price);
    this.#pay(fee);
    const position = openPosition(this.#instrument, { ...opened, fee });
    this.#state.position = position;
    return position;
  }

  /** Sets the distance of the position's trailing stop again; false when there is none. */
  trail(distance: TrailDistance): boolean {
    const position = this.#state.position;
    if (!position?.trailing) return false;
    setTrailDistance(position, position.trailing, distance, this.#instrument);
    return true;
  }

  /** Closes `size` of the position at `price` with its fee; the trade when that closed all of it. */
  closePart(size: DecimalString, price: DecimalString, reason: ExitReason, closedAt: number): BotTrade | null {
    const position = this.#state.position;
    if (position === null) return null;
    const move =
      position.side === 'long'
        ? subtractDecimals(price, position.entryPrice)
        : subtractDecimals(position.entryPrice, price);
    const gross = roundDecimal(multiplyDecimals(size, move), PLACES);
    this.#settle(position, size, price, gross, takerFee(this.#costs, size, price));
    return this.#finishIfFlat(position, reason, closedAt);
  }

  /** An isolated position liquidated loses its margin, whatever the price it is closed at. */
  liquidate(exit: PlannedExit, closedAt: number): BotTrade | null {
    const position = this.#state.position;
    if (position === null) return null;
    const margin = divideDecimals(
      multiplyDecimals(exit.size, position.entryPrice),
      decimal(String(position.leverage)),
      PLACES,
    );
    const loss = subtractDecimals(ZERO, margin ?? ZERO);
    this.#settle(position, exit.size, exit.reference, loss, ZERO);
    return this.#finishIfFlat(position, 'liquidation', closedAt);
  }

  /**
   * A position pays (a long, at a positive rate) or receives an hour of funding on `value`; it counts
   * in the open position's result unless `ofOpen` is false (a paper bot paying for a position it
   * already closed).
   */
  payFunding(value: DecimalString, rate: DecimalString, side: SimPosition['side'], ofOpen = true): DecimalString {
    const owed = roundDecimal(multiplyDecimals(value, rate), PLACES);
    const paid = side === 'long' ? owed : subtractDecimals(ZERO, owed);
    const position = this.#state.position;
    if (ofOpen && position !== null) position.funding = addDecimals(position.funding, paid);
    this.#state.funding = addDecimals(this.#state.funding, paid);
    this.#state.cash = subtractDecimals(this.#state.cash, paid);
    return paid;
  }

  /** Signed size of the position: positive long, negative short, zero flat. */
  signedSize(): DecimalString {
    const position = this.#state.position;
    if (position === null) return ZERO;
    return position.side === 'long' ? position.size : subtractDecimals(ZERO, position.size);
  }

  /** Cash plus the open position marked at `mark`. */
  equity(mark: DecimalString): DecimalString {
    const position = this.#state.position;
    if (position === null) return this.#state.cash;
    const move =
      position.side === 'long'
        ? subtractDecimals(mark, position.entryPrice)
        : subtractDecimals(position.entryPrice, mark);
    return roundDecimal(addDecimals(this.#state.cash, multiplyDecimals(position.size, move)), PLACES);
  }

  #settle(position: SimPosition, size: DecimalString, price: DecimalString, gross: DecimalString, fee: DecimalString) {
    position.size = subtractDecimals(position.size, size);
    position.gross = addDecimals(position.gross, gross);
    position.fees = addDecimals(position.fees, fee);
    position.exitValue = addDecimals(position.exitValue, multiplyDecimals(size, price));
    this.#state.cash = addDecimals(this.#state.cash, gross);
    this.#pay(fee);
  }

  #finishIfFlat(position: SimPosition, reason: ExitReason, closedAt: number): BotTrade | null {
    if (compareDecimals(position.size, ZERO) > 0) return null;
    const sold = subtractDecimals(position.initialSize, position.size);
    const net = subtractDecimals(subtractDecimals(position.gross, position.fees), position.funding);
    this.#state.position = null;
    return {
      side: position.side,
      openedAt: position.openedAt,
      closedAt,
      size: position.initialSize,
      entryPrice: position.entryPrice,
      exitPrice: divideDecimals(position.exitValue, sold, PLACES) ?? position.entryPrice,
      gross: position.gross,
      fees: position.fees,
      funding: position.funding,
      net,
      reason,
      phase: position.phase,
    };
  }

  #pay(fee: DecimalString): void {
    this.#state.cash = subtractDecimals(this.#state.cash, fee);
    this.#state.fees = addDecimals(this.#state.fees, fee);
  }
}
