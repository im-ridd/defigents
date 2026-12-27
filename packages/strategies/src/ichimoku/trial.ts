import {
  compareDecimals,
  decimal,
  decimalFromNumber,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  roundToSignificant,
  type DecimalString,
  type PerpBook,
} from '@defigents/core';
import { bookFill, valueOfPosition, type BasketPosition } from '../basket/account.ts';
import {
  HeldCoins,
  newHeldCoins,
  type BasketEvent,
  type BasketEventKind,
  type BasketQuotes,
  type HeldCoinsState,
} from '../basket/held.ts';
import type { CoinView, IchimokuSide } from './conditions.ts';
import { firstNightOf, ICHIMOKU_RULES, midnightOf, type IchimokuConfig } from './config.ts';

/**
 * A trial of Ichimoku step by step (ADR 0059): every hour the funding paid, the prices and the safety
 * stops; every midnight the coins, first what has to be closed, then what is opened with the places and
 * the money that are left. Whoever runs it reads the markets and saves the state.
 */

const DAY = 86_400_000;
const ZERO = decimal('0');
const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;
const PRICE_DIGITS = 6;

export interface IchimokuState extends HeldCoinsState {
  /** The last midnight that was reviewed; null before the first. */
  reviewed: number | null;
  /** When it could first open something. */
  tradingSince: number | null;
  reviews: number;
  /** New signals left because all the places were taken. */
  crowdedOut: number;
  /** The coins at the last review, the most traded first. */
  coins: readonly CoinView[];
}

/** What was read at a midnight: the coins, and the ones whose candles could not be read. */
export interface DailyReading {
  readonly day: number;
  readonly coins: readonly CoinView[];
  readonly unread: readonly string[];
}

export const newIchimokuTrial = ({ capital }: IchimokuConfig, at: number): IchimokuState => ({
  ...newHeldCoins(capital, at),
  reviewed: null,
  tradingSince: null,
  reviews: 0,
  crowdedOut: 0,
  coins: [],
});

/** The price that closes a position whatever its Kijun says. */
export const safetyStopOf = ({ stop, base }: BasketPosition): DecimalString => stop ?? base;

/** Whether a day ended on the other side of the Kijun of who holds this side. */
const isBeyondKijun = (side: IchimokuSide, { close, kijun }: CoinView): boolean =>
  side === 'long' ? close < kijun : close > kijun;

const hasAll = ({ missing }: CoinView): boolean => missing.length === 0;

export class IchimokuTrial extends HeldCoins {
  readonly #state: IchimokuState;
  /** The money the positions of this step are sized on, and the new signals left out. */
  #money: DecimalString = ZERO;
  #left: string[] = [];

  /** Works on `state` in place. */
  constructor(state: IchimokuState, { capital }: IchimokuConfig) {
    super(state, { capital, stopOf: safetyStopOf, stopText: 'its price reached the safety stop' });
    this.#state = state;
  }

  /** The midnight whose review is still to do, also later in its day. */
  due(now: number): number | undefined {
    const day = midnightOf(now);
    const { reviewed } = this.#state;
    return reviewed !== null && reviewed >= day ? undefined : day;
  }

  /**
   * The midnight of the next look, today's while it is still to do; for one that never could open anything,
   * the first that can.
   */
  nextReview(now: number): number {
    const next = this.due(now) ?? midnightOf(now) + DAY;
    return this.#state.tradingSince === null ? Math.max(next, firstNightOf(now)) : next;
  }

  /** Whether enough was read to review: everything, or the rest once it waited; with a source down, never. */
  isReady({ day, coins, unread }: DailyReading, now: number): boolean {
    if (unread.length === 0) return true;
    return coins.length > 0 && now >= day + ICHIMOKU_RULES.patience;
  }

  /** Says once that a review waits, and for what. */
  wait({ day, unread }: DailyReading): BasketEvent[] {
    return this.waitFor(day, unread, { day });
  }

  /** Marks to be closed what ended its day beyond its Kijun; says which positions could not be judged. */
  review({ day, coins }: DailyReading): BasketEvent[] {
    const state = this.#state;
    state.coins = coins;
    state.reviewed = day;
    state.reviews += 1;
    const views = new Map(coins.map((c) => [c.coin, c]));
    return this.account.positions.flatMap((position): BasketEvent[] => {
      const { coin, side } = position;
      const view = views.get(coin);
      if (view === undefined) {
        const message = `Kept ${coin}, ${side}, without looking at its Kijun: its candles are missing today`;
        return [{ kind: 'skipped', message, details: { coin, side } }];
      }
      if (isBeyondKijun(side, view)) position.leaving ??= 'kijun';
      return [];
    });
  }

  /**
   * The new signals there is a place for, once what had to be closed was closed; none when the review is so
   * late that the prices are others.
   */
  signals(now: number): CoinView[] {
    const { reviewed, coins } = this.#state;
    if (reviewed === null || now >= reviewed + ICHIMOKU_RULES.lateAfter) return [];
    this.#state.tradingSince ??= now;
    this.#money = this.account.equity();
    const fresh = coins.filter((c) => c.listed && c.since === 1 && this.account.held(c.coin) === undefined);
    const places = Math.max(0, ICHIMOKU_RULES.slots - this.account.positions.length);
    this.#left = fresh.slice(places).map((c) => c.coin);
    this.#state.crowdedOut += this.#left.length;
    return fresh.slice(0, places);
  }

  /** Opens a signal at the prices of its book, smaller the more its price moves, with its safety stop. */
  open({ coin, side, range }: CoinView, quotes: BasketQuotes, book: PerpBook | undefined, now: number): BasketEvent {
    const mark = quotes.get(coin)?.mark;
    if (mark === undefined) return this.#leftOut(coin, side, 'it has no price');
    const { risk, stopRanges, most, minOrder } = ICHIMOKU_RULES;
    const share = Math.min((risk * Number(mark)) / (stopRanges * range), most);
    const value = multiplyDecimals(this.#money, decimal(share.toFixed(SIZE_DECIMALS)));
    if (compareDecimals(value, minOrder) < 0) return this.#leftOut(coin, side, 'its position would be under 10 USDC');
    const size = roundToSignificant(divideDecimals(value, mark, 12) ?? ZERO, SIZE_DIGITS, SIZE_DECIMALS, 'down');
    const fill = bookFill(book, side === 'long', size);
    if (fill === undefined) return this.#leftOut(coin, side, 'its order book is too thin or was not read');
    const position = this.account.open(coin, side, size, fill, now);
    const away = side === 'long' ? -stopRanges * range : stopRanges * range;
    // A coin that moves a third of its price a day has no stop above zero: only its Kijun closes it.
    const stop = Math.max(0, Number(fill.price) + away);
    position.stop = decimalFromNumber(Number(stop.toPrecision(PRICE_DIGITS)));
    return {
      kind: 'opened',
      message:
        `Opened ${coin}, ${side}, for ${roundDecimal(valueOfPosition(position), 2)} USDC at ${fill.price}: ` +
        `all five conditions are met since yesterday, safety stop at ${position.stop}`,
      details: { coin, side, size, at: fill.price, middle: fill.middle, stop: position.stop },
    };
  }

  #leftOut(coin: string, side: IchimokuSide, why: string): BasketEvent {
    return { kind: 'skipped', message: `Did not open ${coin}, ${side}: ${why}`, details: { coin, side } };
  }

  /** The word on a review, once its orders are in; it keeps the whole list. */
  reviewed(events: readonly BasketEvent[]): BasketEvent {
    const { reviewed: day, coins } = this.#state;
    const counted = (kind: BasketEventKind): string => String(events.filter((e) => e.kind === kind).length);
    const listed = coins.filter((c) => c.listed);
    const left = this.#left.length === 0 ? '' : `, left ${this.#left.join(', ')} as all the places are taken`;
    return {
      kind: 'reviewed',
      message:
        `Looked at ${String(listed.length)} coins, ${String(listed.filter(hasAll).length)} meet all the conditions: ` +
        `opened ${counted('opened')}, closed ${counted('closed')}${left}`,
      details: { day, equity: this.account.equity(), coins, left: this.#left },
    };
  }
}
