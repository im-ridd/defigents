import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  roundDecimal,
  roundToSignificant,
  subtractDecimals,
  type DecimalString,
  type PerpBook,
  type PerpMinute,
  type PerpQuote,
  type PerpTape,
} from '@defigents/core';
import { signed, yearly } from '../funding/held.ts';
import {
  BasketAccount,
  bookFill,
  newBasketAccount,
  valueOfPosition,
  type BasketAccountState,
  type BasketCloseReason,
  type BasketFill,
  type BasketPosition,
} from './account.ts';
import { BASKET_RULES, firstReviewOf, mondayOf, type CoinBasketConfig } from './config.ts';
import { rankCoins, type BasketSide, type RankedCoin, type ScoredCoin } from './ranking.ts';

/**
 * A basket of coins step by step (ADR 0048): every hour the funding paid, the prices and the stops; on
 * Mondays the ranking and the orders that bring the positions to it. Whoever runs it reads the markets
 * and saves the state; nothing here waits for anything.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** After a longer stop of the worker the older hours are not paid. */
const MAX_HOURS = 168;
const ZERO = decimal('0');
const ONE = decimal('1');
const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;
const WEIGHT_PLACES = 8;
const DAYS_A_YEAR = 365;

export interface CoinBasketState {
  readonly account: BasketAccountState;
  readonly startedAt: number;
  /** Start of the last hour of funding paid. */
  fundedHour: number;
  /** Hours paid at the venue's current rate, because their own was not read. */
  estimatedHours: number;
  /** The last Monday that was reviewed or passed over; null before the first. */
  reviewed: number | null;
  /** The last Monday whose review was said to wait. */
  waited: number | null;
  /** When the first orders were sent. */
  tradingSince: number | null;
  /** Mondays with a ranking, and those left as they were because too few coins qualified. */
  reviews: number;
  passed: number;
  stops: number;
  /** The last ranking, from the lowest funding to the highest, and its Monday. */
  ranking: readonly RankedCoin[];
  rankedOn: number | null;
  /** The most money it had, and the deepest fall from there, as a fraction. */
  peak: DecimalString;
  deepest: number;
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

/** What was read for a review: the coins that qualify, and the ones that could not be judged. */
export interface BasketReading {
  readonly monday: number;
  readonly coins: readonly ScoredCoin[];
  readonly unread: readonly string[];
}

/** A coin to bring to a size on a side. */
export interface BasketTarget {
  readonly coin: string;
  readonly side: BasketSide;
  readonly size: DecimalString;
}

const CLOSE_TEXT: Readonly<Record<BasketCloseReason, string>> = {
  stopped: 'the trial was stopped',
  ranking: 'its funding no longer puts it on this side',
  stop: 'its price went 50% against it since the last review',
  delisted: 'the exchange closed its market',
};

export function newCoinBasket({ capital }: CoinBasketConfig, at: number): CoinBasketState {
  return {
    account: newBasketAccount(capital),
    startedAt: at,
    fundedHour: Math.floor(at / HOUR) * HOUR - HOUR,
    estimatedHours: 0,
    reviewed: null,
    waited: null,
    tradingSince: null,
    reviews: 0,
    passed: 0,
    stops: 0,
    ranking: [],
    rankedOn: null,
    peak: capital,
    deepest: 0,
  };
}

/** The other way for a short: what is worse for a long is better for it. */
const against = (side: BasketSide, price: DecimalString, share: DecimalString): DecimalString =>
  multiplyDecimals(price, side === 'long' ? subtractDecimals(ONE, share) : addDecimals(ONE, share));

const isWorse = (side: BasketSide, a: DecimalString, b: DecimalString): boolean =>
  side === 'long' ? compareDecimals(a, b) < 0 : compareDecimals(a, b) > 0;

/** The price that closes a position. */
export const stopPriceOf = ({ side, base }: BasketPosition): DecimalString => against(side, base, BASKET_RULES.stop);

/** What the stop fills at in the first minute that touched it: never better than its level. */
function stopFill(position: BasketPosition, minutes: readonly PerpMinute[]): BasketFill | undefined {
  const { side } = position;
  const level = stopPriceOf(position);
  const touched = minutes.find((m) => !isWorse(side, level, side === 'long' ? m.low : m.high));
  if (touched === undefined) return undefined;
  const slipped = against(side, level, BASKET_RULES.stopSlippage);
  return { price: isWorse(side, touched.close, slipped) ? touched.close : slipped };
}

const magnitudeOf = (amount: DecimalString): DecimalString =>
  compareDecimals(amount, ZERO) < 0 ? negateDecimal(amount) : amount;
const usdc = (amount: DecimalString): string => `${roundDecimal(amount, 2)} USDC`;
/** What a week of funding comes to in a year. */
const aYear = (funding: DecimalString): string =>
  yearly((Number(funding) * DAYS_A_YEAR) / BASKET_RULES.signalDays).replace(/^(?!-)/, '+');

export class CoinBasket {
  readonly #state: CoinBasketState;
  readonly #config: CoinBasketConfig;
  readonly #account: BasketAccount;
  /** What this step changed the size of, for the word on its review. */
  readonly #resized: (BasketTarget & { readonly at: DecimalString })[] = [];

  /** Works on `state` in place. */
  constructor(state: CoinBasketState, config: CoinBasketConfig) {
    this.#state = state;
    this.#config = config;
    this.#account = new BasketAccount(state.account);
  }

  get account(): BasketAccount {
    return this.#account;
  }

  /** What was made so far, over the money it started with. */
  result(): DecimalString {
    return subtractDecimals(this.#account.equity(), this.#config.capital);
  }

  /** Follows the venue's prices; a coin without one keeps its last, and after a while it is closed at it. */
  follow(quotes: BasketQuotes, now: number): void {
    for (const position of this.#account.positions) {
      const quote = quotes.get(position.coin);
      if (quote !== undefined) {
        position.mark = quote.mark;
        position.pricedAt = now;
      } else if (now - position.pricedAt >= BASKET_RULES.goneAfter) position.leaving = 'delisted';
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
      const { coin, mark } = position;
      const tape = tapes.get(coin);
      const fill = stopFill(position, tape?.minutes ?? [{ start: now, low: mark, high: mark, close: mark }]);
      if (tape !== undefined) position.checkedAt = now;
      if (fill === undefined) return [];
      this.#state.stops += 1;
      return [this.#close(position, 'stop', fill)];
    });
  }

  /** The Monday whose review is still to do, also later in its week. */
  due(now: number): number | undefined {
    const monday = mondayOf(now);
    const { reviewed, startedAt } = this.#state;
    if (reviewed !== null && reviewed >= monday) return undefined;
    return monday >= firstReviewOf(startedAt) ? monday : undefined;
  }

  /** The Monday of the next review: this week's while it is still to do. */
  nextReview(now: number): number {
    return this.due(now) ?? mondayOf(now) + WEEK;
  }

  /** Whether enough was read to review: everything, or enough coins once it waited long enough. */
  isReady({ monday, coins, unread }: BasketReading, now: number): boolean {
    if (unread.length === 0) return true;
    return coins.length >= BASKET_RULES.least && now >= monday + BASKET_RULES.patience;
  }

  /** Says once that a review waits, and for what. */
  wait({ monday, unread }: BasketReading): BasketEvent[] {
    if (this.#state.waited === monday) return [];
    this.#state.waited = monday;
    const markets = unread.length === 1 ? '1 market' : `${String(unread.length)} markets`;
    return [
      {
        kind: 'skipped',
        message: `The review waits for the next hour: the data of ${markets} could not be read`,
        details: { monday, unread: unread.slice(0, 20) },
      },
    ];
  }

  hasTooFew({ coins }: BasketReading): boolean {
    return coins.length < BASKET_RULES.least;
  }

  /** Too few coins: the positions stay as they are until next Monday. */
  pass({ monday, coins }: BasketReading): BasketEvent {
    this.#state.reviewed = monday;
    this.#state.passed += 1;
    const { least } = BASKET_RULES;
    return {
      kind: 'skipped',
      message: `Only ${String(coins.length)} coins qualify this Monday and it takes ${String(least)}: nothing was changed`,
      details: { monday, coins: coins.map((c) => c.coin) },
    };
  }

  /**
   * Ranks the coins and tells what to trade: what is no longer on its side is marked to be closed, the rest
   * comes back with the size it should have. Changes too small to be worth an order are left out.
   */
  review({ monday, coins }: BasketReading, quotes: BasketQuotes, now: number): BasketTarget[] {
    const state = this.#state;
    const equity = this.#account.equity();
    state.ranking = rankCoins(coins);
    state.rankedOn = monday;
    state.reviewed = monday;
    state.reviews += 1;
    state.tradingSince ??= now;
    const chosen = new Map(state.ranking.map((c) => [c.coin, c]));
    for (const position of this.#account.positions) {
      if (chosen.get(position.coin)?.side === position.side) this.#rebase(position, now);
      else position.leaving ??= 'ranking';
    }
    const smallest = this.#smallestOrder(equity);
    return state.ranking.flatMap(({ coin, side, weight }) => {
      const mark = quotes.get(coin)?.mark;
      if (side === null || mark === undefined) return [];
      const held = this.#account.held(coin);
      const value = multiplyDecimals(equity, decimal(weight.toFixed(WEIGHT_PLACES)));
      const change = subtractDecimals(value, held?.side === side ? valueOfPosition(held) : ZERO);
      if (compareDecimals(magnitudeOf(change), smallest) < 0) return [];
      const size = divideDecimals(value, mark, 12) ?? ZERO;
      return [{ coin, side, size: roundToSignificant(size, SIZE_DIGITS, SIZE_DECIMALS, 'down') }];
    });
  }

  /** The stop starts again from the price of this review; one that could not be closed before stays after all. */
  #rebase(position: BasketPosition, now: number): void {
    position.base = position.mark;
    position.checkedAt = now;
    position.leaving = null;
  }

  #smallestOrder(equity: DecimalString): DecimalString {
    const { usdc: least, share } = BASKET_RULES.minOrder;
    const part = multiplyDecimals(equity, share);
    return compareDecimals(part, least) < 0 ? least : part;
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
    const reason = leaving ?? 'ranking';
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
    const result = this.#account.close(position, fill);
    return {
      kind: 'closed',
      message:
        `Closed ${coin}, ${side}, ${CLOSE_TEXT[reason]}: ${signed(result.net)} USDC ` +
        `(prices ${signed(result.price)}, funding ${signed(result.funding)}, fees ${signed(negateDecimal(result.fees))})`,
      details: { coin, side, size, reason, at: fill.price, ...result },
    };
  }

  /** Brings a coin to its size at the prices of its book: a new position, or more or less of the one held. */
  trade({ coin, side, size }: BasketTarget, book: PerpBook | undefined, now: number): BasketEvent[] {
    const held = this.#account.held(coin);
    if (held !== undefined && held.side !== side) return [this.#leftOut(coin, side, 'the other side is still open')];
    const added = held === undefined ? size : subtractDecimals(size, held.size);
    const growing = compareDecimals(added, ZERO) > 0;
    const fill = bookFill(book, (side === 'long') === growing, magnitudeOf(added));
    if (fill === undefined) return [this.#leftOut(coin, side, 'its order book is too thin or was not read')];
    if (held !== undefined) {
      this.#account.resize(held, size, fill);
      this.#resized.push({ coin, side, size, at: fill.price });
      return [];
    }
    const position = this.#account.open(coin, side, size, fill, now);
    const funding = this.#state.ranking.find((c) => c.coin === coin)?.funding ?? ZERO;
    return [
      {
        kind: 'opened',
        message: `Opened ${coin}, ${side}, for ${usdc(valueOfPosition(position))}: ${aYear(funding)} of funding on Binance`,
        details: { coin, side, size, at: fill.price, middle: fill.middle },
      },
    ];
  }

  #leftOut(coin: string, side: BasketSide, why: string): BasketEvent {
    return {
      kind: 'skipped',
      message: `Left ${coin}, ${side}, as it was until next Monday: ${why}`,
      details: { coin, side },
    };
  }

  /** The word on a review, once its orders are in; it keeps the whole ranking. */
  reviewed(events: readonly BasketEvent[]): BasketEvent {
    const { reviewed: monday, ranking } = this.#state;
    const counted = (kind: BasketEventKind): string => String(events.filter((e) => e.kind === kind).length);
    const sides = ranking.filter((c) => c.side !== null).length / 2;
    return {
      kind: 'reviewed',
      message:
        `Ranked ${String(ranking.length)} coins, ${String(sides)} on each side: opened ${counted('opened')}, ` +
        `closed ${counted('closed')}, changed the size of ${String(this.#resized.length)}`,
      details: { monday, equity: this.#account.equity(), ranking, resized: this.#resized },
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
