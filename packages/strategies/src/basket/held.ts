import {
  addDecimals,
  compareDecimals,
  decimal,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
  type DecimalString,
  type PerpBook,
  type PerpMinute,
  type PerpQuote,
  type PerpTape,
} from '@defigents/core';
import { signed } from '../funding/held.ts';
import {
  BasketAccount,
  bookFill,
  newBasketAccount,
  type BasketAccountState,
  type BasketCloseReason,
  type BasketFill,
  type BasketPosition,
} from './account.ts';
import type { BasketSide } from './ranking.ts';

/**
 * Many coins held at once with simulated money, whatever chose them: the funding basket (ADR 0048) and
 * Ichimoku (ADR 0059). Every hour the prices, the funding paid and the stops; which coins to hold is up
 * to who extends this. Whoever runs it reads the markets and saves the state.
 */

const HOUR = 3_600_000;
/** After a longer stop of the worker the older hours are not paid. */
const MAX_HOURS = 168;
/** A coin held without a price for this long, three steps, counts as closed by the venue. */
const GONE_AFTER = 2.5 * HOUR;
/** What the order of a stop is filled worse than its level. */
const STOP_SLIPPAGE = decimal('0.01');
const ZERO = decimal('0');
const ONE = decimal('1');

export interface HeldCoinsState {
  readonly account: BasketAccountState;
  readonly startedAt: number;
  /** Start of the last hour of funding paid. */
  fundedHour: number;
  /** Hours paid at the venue's current rate, because their own was not read. */
  estimatedHours: number;
  /** The last review that was said to wait. */
  waited: number | null;
  stops: number;
  /** The most money it had, and the deepest fall from there, as a fraction. */
  peak: DecimalString;
  deepest: number;
}

/** What one strategy decides for all its positions. */
export interface HeldCoinsRules {
  readonly capital: DecimalString;
  /** The price that closes a position, whatever else happens. */
  readonly stopOf: (position: BasketPosition) => DecimalString;
  readonly stopText: string;
}

export type BasketEventKind = 'stopped' | 'opened' | 'closed' | 'reviewed' | 'skipped' | 'error';

export interface BasketEvent {
  readonly kind: BasketEventKind;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/** The venue's quotes by coin. */
export type BasketQuotes = ReadonlyMap<string, PerpQuote>;
/** The rate paid on a coin in the hour starting at `hour`. */
export type BasketRate = (coin: string, hour: number) => DecimalString | undefined;

const CLOSE_TEXT: Readonly<Record<Exclude<BasketCloseReason, 'stop'>, string>> = {
  stopped: 'the trial was stopped',
  ranking: 'its funding no longer puts it on this side',
  kijun: 'its day ended beyond the Kijun line',
  delisted: 'the exchange closed its market',
};

export const newHeldCoins = (capital: DecimalString, at: number): HeldCoinsState => ({
  account: newBasketAccount(capital),
  startedAt: at,
  fundedHour: Math.floor(at / HOUR) * HOUR - HOUR,
  estimatedHours: 0,
  waited: null,
  stops: 0,
  peak: capital,
  deepest: 0,
});

/** The other way for a short: what is worse for a long is better for it. */
export const against = (side: BasketSide, price: DecimalString, share: DecimalString): DecimalString =>
  multiplyDecimals(price, side === 'long' ? subtractDecimals(ONE, share) : addDecimals(ONE, share));

const isWorse = (side: BasketSide, a: DecimalString, b: DecimalString): boolean =>
  side === 'long' ? compareDecimals(a, b) < 0 : compareDecimals(a, b) > 0;

/** What a stop fills at in the first minute that touched its level: never better than it. */
function stopFill(side: BasketSide, level: DecimalString, minutes: readonly PerpMinute[]): BasketFill | undefined {
  const touched = minutes.find((m) => !isWorse(side, level, side === 'long' ? m.low : m.high));
  if (touched === undefined) return undefined;
  const slipped = against(side, level, STOP_SLIPPAGE);
  return { price: isWorse(side, touched.close, slipped) ? touched.close : slipped };
}

export class HeldCoins {
  readonly #state: HeldCoinsState;
  readonly #rules: HeldCoinsRules;
  readonly #account: BasketAccount;

  /** Works on `state` in place. */
  constructor(state: HeldCoinsState, rules: HeldCoinsRules) {
    this.#state = state;
    this.#rules = rules;
    this.#account = new BasketAccount(state.account);
  }

  get account(): BasketAccount {
    return this.#account;
  }

  /** Start of the last hour of funding paid. */
  get fundedHour(): number {
    return this.#state.fundedHour;
  }

  /** What was made so far, over the money it started with. */
  result(): DecimalString {
    return subtractDecimals(this.#account.equity(), this.#rules.capital);
  }

  /** Follows the venue's prices; a coin without one keeps its last, and after a while it is closed at it. */
  follow(quotes: BasketQuotes, now: number): void {
    for (const position of this.#account.positions) {
      const quote = quotes.get(position.coin);
      if (quote !== undefined) {
        position.mark = quote.mark;
        position.pricedAt = now;
      } else if (now - position.pricedAt >= GONE_AFTER) position.leaving = 'delisted';
    }
  }

  /**
   * Pays the hours that ended since the last one paid. The venue pays at the end of the hour whoever holds
   * the position then, so an hour that ended before a position opened owes it nothing.
   */
  payFunding(paid: BasketRate, quotes: BasketQuotes, now: number): void {
    const state = this.#state;
    const last = Math.floor(now / HOUR) * HOUR - HOUR;
    const first = Math.max(state.fundedHour + HOUR, last - (MAX_HOURS - 1) * HOUR);
    for (let hour = first; hour <= last; hour += HOUR) {
      for (const position of this.#account.positions) {
        if (position.openedAt >= hour + HOUR) continue;
        const own = paid(position.coin, hour);
        if (own === undefined) state.estimatedHours += 1;
        this.#account.accrue(position, own ?? quotes.get(position.coin)?.funding ?? ZERO);
      }
    }
    state.fundedHour = Math.max(state.fundedHour, last);
  }

  /** Closes what touched its stop since it was last checked; without its trades, by its price now. */
  stopOut(tapes: ReadonlyMap<string, PerpTape>, now: number): BasketEvent[] {
    return this.#account.positions.flatMap((position) => {
      const { coin, side, mark } = position;
      const tape = tapes.get(coin);
      const minutes = tape?.minutes ?? [{ start: now, low: mark, high: mark, close: mark }];
      const fill = stopFill(side, this.#rules.stopOf(position), minutes);
      if (tape !== undefined) position.checkedAt = now;
      if (fill === undefined) return [];
      this.#state.stops += 1;
      return [this.#close(position, 'stop', fill)];
    });
  }

  /** Says once that a review waits, and for what. */
  protected waitFor(review: number, unread: readonly string[], details: BasketEvent['details']): BasketEvent[] {
    if (this.#state.waited === review) return [];
    this.#state.waited = review;
    const markets = unread.length === 1 ? '1 market' : `${String(unread.length)} markets`;
    return [
      {
        kind: 'skipped',
        message: `The review waits for the next hour: the data of ${markets} could not be read`,
        details: { ...details, unread: unread.slice(0, 20) },
      },
    ];
  }

  /** Marks everything to be closed for good. */
  leaveAll(): void {
    for (const position of this.#account.positions) position.leaving = 'stopped';
  }

  /** What still has to be closed. */
  leaving(): readonly BasketPosition[] {
    return this.#account.positions.filter((p) => p.leaving !== null);
  }

  /** Closes a position in its book; without one it stays, to be tried again at the next step. */
  leave(position: BasketPosition, book: PerpBook | undefined): BasketEvent {
    const { coin, side, size, mark, leaving } = position;
    const reason = leaving ?? 'stopped';
    const fill = reason === 'delisted' ? { price: mark } : bookFill(book, side === 'short', size);
    if (fill !== undefined) return this.#close(position, reason, fill);
    return {
      kind: 'error',
      message: `Could not close ${coin}: its order book is too thin or was not read, it is tried again every hour`,
      details: { coin, side, reason },
    };
  }

  #close(position: BasketPosition, reason: BasketCloseReason, fill: BasketFill): BasketEvent {
    const { coin, side, size } = position;
    const why = reason === 'stop' ? this.#rules.stopText : CLOSE_TEXT[reason];
    const result = this.#account.close(position, fill);
    return {
      kind: 'closed',
      message:
        `Closed ${coin}, ${side}, ${why}: ${signed(result.net)} USDC ` +
        `(prices ${signed(result.price)}, funding ${signed(result.funding)}, fees ${signed(negateDecimal(result.fees))})`,
      details: { coin, side, size, reason, at: fill.price, ...result },
    };
  }

  /** Keeps the most money it had and how far it fell from there. */
  measure(): void {
    const state = this.#state;
    const equity = this.#account.equity();
    if (compareDecimals(equity, state.peak) > 0) state.peak = equity;
    state.deepest = Math.max(state.deepest, this.fall());
  }

  /** How far the money is now under the most it was, as a fraction. */
  fall(): number {
    return Math.max(0, 1 - Number(this.#account.equity()) / Number(this.#state.peak));
  }

  /** The last word, with nothing left open. */
  finish(): BasketEvent {
    const result = this.result();
    return { kind: 'stopped', message: `Stopped: ${signed(result)} USDC in all`, details: { result } };
  }
}
