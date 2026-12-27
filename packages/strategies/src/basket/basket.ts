import {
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
} from '@defigents/core';
import { yearly } from '../funding/held.ts';
import { bookFill, valueOfPosition, type BasketPosition } from './account.ts';
import { BASKET_RULES, firstReviewOf, mondayOf, type CoinBasketConfig } from './config.ts';
import {
  against,
  HeldCoins,
  newHeldCoins,
  type BasketEvent,
  type BasketEventKind,
  type BasketQuotes,
  type HeldCoinsState,
} from './held.ts';
import { rankCoins, type BasketSide, type RankedCoin, type ScoredCoin } from './ranking.ts';

/**
 * A basket of coins step by step (ADR 0048): every hour the funding paid, the prices and the stops; on
 * Mondays the ranking and the orders that bring the positions to it. Whoever runs it reads the markets
 * and saves the state; nothing here waits for anything.
 */

const WEEK = 7 * 24 * 3_600_000;
const ZERO = decimal('0');
const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;
const WEIGHT_PLACES = 8;
const DAYS_A_YEAR = 365;

export interface CoinBasketState extends HeldCoinsState {
  /** The last Monday that was reviewed or passed over; null before the first. */
  reviewed: number | null;
  /** When the first orders were sent. */
  tradingSince: number | null;
  /** Mondays with a ranking, and those left as they were because too few coins qualified. */
  reviews: number;
  passed: number;
  /** The last ranking, from the lowest funding to the highest, and its Monday. */
  ranking: readonly RankedCoin[];
  rankedOn: number | null;
}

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

export const newCoinBasket = ({ capital }: CoinBasketConfig, at: number): CoinBasketState => ({
  ...newHeldCoins(capital, at),
  reviewed: null,
  tradingSince: null,
  reviews: 0,
  passed: 0,
  ranking: [],
  rankedOn: null,
});

/** The price that closes a position. */
export const stopPriceOf = ({ side, base }: BasketPosition): DecimalString => against(side, base, BASKET_RULES.stop);

const magnitudeOf = (amount: DecimalString): DecimalString =>
  compareDecimals(amount, ZERO) < 0 ? negateDecimal(amount) : amount;
const usdc = (amount: DecimalString): string => `${roundDecimal(amount, 2)} USDC`;
/** What a week of funding comes to in a year. */
const aYear = (funding: DecimalString): string =>
  yearly((Number(funding) * DAYS_A_YEAR) / BASKET_RULES.signalDays).replace(/^(?!-)/, '+');

export class CoinBasket extends HeldCoins {
  readonly #state: CoinBasketState;
  /** What this step changed the size of, for the word on its review. */
  readonly #resized: (BasketTarget & { readonly at: DecimalString })[] = [];

  /** Works on `state` in place. */
  constructor(state: CoinBasketState, { capital }: CoinBasketConfig) {
    super(state, { capital, stopOf: stopPriceOf, stopText: 'its price went 50% against it since the last review' });
    this.#state = state;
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
    return this.waitFor(monday, unread, { monday });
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
    const equity = this.account.equity();
    state.ranking = rankCoins(coins);
    state.rankedOn = monday;
    state.reviewed = monday;
    state.reviews += 1;
    state.tradingSince ??= now;
    const chosen = new Map(state.ranking.map((c) => [c.coin, c]));
    for (const position of this.account.positions) {
      if (chosen.get(position.coin)?.side === position.side) this.#rebase(position, now);
      else position.leaving ??= 'ranking';
    }
    const smallest = this.#smallestOrder(equity);
    return state.ranking.flatMap(({ coin, side, weight }) => {
      const mark = quotes.get(coin)?.mark;
      if (side === null || mark === undefined) return [];
      const held = this.account.held(coin);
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

  /** Brings a coin to its size at the prices of its book: a new position, or more or less of the one held. */
  trade({ coin, side, size }: BasketTarget, book: PerpBook | undefined, now: number): BasketEvent[] {
    const held = this.account.held(coin);
    if (held !== undefined && held.side !== side) return [this.#leftOut(coin, side, 'the other side is still open')];
    const added = held === undefined ? size : subtractDecimals(size, held.size);
    const growing = compareDecimals(added, ZERO) > 0;
    const fill = bookFill(book, (side === 'long') === growing, magnitudeOf(added));
    if (fill === undefined) return [this.#leftOut(coin, side, 'its order book is too thin or was not read')];
    if (held !== undefined) {
      this.account.resize(held, size, fill);
      this.#resized.push({ coin, side, size, at: fill.price });
      return [];
    }
    const position = this.account.open(coin, side, size, fill, now);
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
      details: { monday, equity: this.account.equity(), ranking, resized: this.#resized },
    };
  }
}
