import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
  sumDecimals,
  type DecimalString,
  type PerpBook,
} from '@defigents/core';
import { fillPrice, money } from '../funding/book.ts';
import { FUNDING_VENUE_TERMS } from '../funding/config.ts';
import type { BasketSide } from './ranking.ts';

/**
 * The simulated account of a basket (ADR 0048): one on Hyperliquid, with its positions long and short.
 * Plain JSON, saved after every step.
 */

const ZERO = decimal('0');
const HALF = decimal('0.5');
const PRICE_PLACES = 12;
const { takerFee } = FUNDING_VENUE_TERMS.hyperliquid;

/** Why a position is closed. */
export type BasketCloseReason = 'stopped' | 'ranking' | 'kijun' | 'stop' | 'delisted';

export interface BasketPosition {
  readonly coin: string;
  readonly side: BasketSide;
  /** Coins. */
  size: DecimalString;
  /** The mean price they were taken at. */
  entry: DecimalString;
  mark: DecimalString;
  /** When it last had a price. */
  pricedAt: number;
  /** The price of the last review, which the stop is counted from... */
  base: DecimalString;
  /** ...and until when what it traded at was checked against it. */
  checkedAt: number;
  /** A stop of its own, set when it was opened, for the trials that do not count it from a review. */
  stop?: DecimalString;
  readonly openedAt: number;
  /** What the price made on the coins already given back. */
  realized: DecimalString;
  /** Funding received, minus what was paid. */
  funding: DecimalString;
  fees: DecimalString;
  /** Why it has to be closed, as soon as there is a book to do it in. */
  leaving: BasketCloseReason | null;
}

export interface BasketAccountState {
  /** USDC without the price result of the open positions. */
  cash: DecimalString;
  positions: BasketPosition[];
  orders: number;
  /** USD traded, and what it took: the fees, and how much worse than the middle of the books the orders filled. */
  traded: DecimalString;
  fees: DecimalString;
  crossing: DecimalString;
  /** Funding received, minus what was paid. */
  funding: DecimalString;
}

/** What an order is filled at; without a middle where the price does not come from a book. */
export interface BasketFill {
  readonly price: DecimalString;
  readonly middle?: DecimalString;
}

/** A position in USDC, from its opening to now. */
export interface BasketResult {
  readonly price: DecimalString;
  readonly funding: DecimalString;
  readonly fees: DecimalString;
  readonly net: DecimalString;
}

export const newBasketAccount = (capital: DecimalString): BasketAccountState => ({
  cash: capital,
  positions: [],
  orders: 0,
  traded: ZERO,
  fees: ZERO,
  crossing: ZERO,
  funding: ZERO,
});

/** The price of taking `size` coins from a book; undefined without a book, or when it is too thin. */
export function bookFill(book: PerpBook | undefined, buying: boolean, size: DecimalString): BasketFill | undefined {
  const [bid, ask] = [book?.bids[0], book?.asks[0]];
  if (book === undefined || bid === undefined || ask === undefined) return undefined;
  const price = fillPrice(buying ? book.asks : book.bids, size);
  return price === undefined ? undefined : { price, middle: multiplyDecimals(addDecimals(bid.price, ask.price), HALF) };
}

/** What a move of the price does to `size` coins held on a side. */
function priceResult(side: BasketSide, size: DecimalString, from: DecimalString, to: DecimalString): DecimalString {
  const result = multiplyDecimals(size, subtractDecimals(to, from));
  return side === 'long' ? result : negateDecimal(result);
}

/** USD of a position at its last price. */
export const valueOfPosition = ({ size, mark }: BasketPosition): DecimalString => multiplyDecimals(size, mark);

/** What a position made so far, at its last price. */
export function resultOfPosition({ side, size, entry, mark, realized, funding, fees }: BasketPosition): BasketResult {
  const price = money(addDecimals(realized, priceResult(side, size, entry, mark)));
  return { price, funding, fees, net: subtractDecimals(addDecimals(price, funding), fees) };
}

/** Whether changing a position of a side means buying. */
const isBuying = (side: BasketSide, growing: boolean): boolean => (side === 'long') === growing;

export class BasketAccount {
  readonly #state: BasketAccountState;

  /** Works on `state` in place. */
  constructor(state: BasketAccountState) {
    this.#state = state;
  }

  get positions(): readonly BasketPosition[] {
    return this.#state.positions;
  }

  held(coin: string): BasketPosition | undefined {
    return this.#state.positions.find((p) => p.coin === coin);
  }

  /** The money with the open positions at their last prices. */
  equity(): DecimalString {
    const open = this.#state.positions.map((p) => priceResult(p.side, p.size, p.entry, p.mark));
    return money(sumDecimals([this.#state.cash, ...open]));
  }

  open(coin: string, side: BasketSide, size: DecimalString, fill: BasketFill, at: number): BasketPosition {
    const position: BasketPosition = {
      coin,
      side,
      size,
      entry: fill.price,
      mark: fill.price,
      pricedAt: at,
      base: fill.price,
      checkedAt: at,
      openedAt: at,
      realized: ZERO,
      funding: ZERO,
      fees: this.#pay(size, fill, isBuying(side, true)),
      leaving: null,
    };
    this.#state.positions.push(position);
    return position;
  }

  /** Brings a position to `size` coins, on the side it is. */
  resize(position: BasketPosition, size: DecimalString, fill: BasketFill): void {
    const { side } = position;
    const added = subtractDecimals(size, position.size);
    if (compareDecimals(added, ZERO) > 0) {
      const paid = addDecimals(multiplyDecimals(position.size, position.entry), multiplyDecimals(added, fill.price));
      position.entry = divideDecimals(paid, size, PRICE_PLACES) ?? position.entry;
      position.size = size;
      position.fees = addDecimals(position.fees, this.#pay(added, fill, isBuying(side, true)));
    } else {
      this.#giveBack(position, negateDecimal(added), fill);
    }
  }

  close(position: BasketPosition, fill: BasketFill): BasketResult {
    this.#giveBack(position, position.size, fill);
    this.#state.positions = this.#state.positions.filter((p) => p !== position);
    return resultOfPosition(position);
  }

  /** An hour of funding on a position, at its last price: a positive rate is paid by longs to shorts. */
  accrue(position: BasketPosition, rate: DecimalString): void {
    const owed = money(multiplyDecimals(valueOfPosition(position), rate));
    const received = position.side === 'short' ? owed : negateDecimal(owed);
    position.funding = addDecimals(position.funding, received);
    this.#state.funding = addDecimals(this.#state.funding, received);
    this.#state.cash = addDecimals(this.#state.cash, received);
  }

  #giveBack(position: BasketPosition, size: DecimalString, fill: BasketFill): void {
    const made = money(priceResult(position.side, size, position.entry, fill.price));
    position.realized = addDecimals(position.realized, made);
    position.size = subtractDecimals(position.size, size);
    position.fees = addDecimals(position.fees, this.#pay(size, fill, isBuying(position.side, false)));
    this.#state.cash = addDecimals(this.#state.cash, made);
  }

  /** Counts an order and takes its fee; returns it. What the book took is already in the price. */
  #pay(size: DecimalString, { price, middle = price }: BasketFill, buying: boolean): DecimalString {
    const state = this.#state;
    const traded = multiplyDecimals(size, price);
    const fee = money(multiplyDecimals(traded, takerFee));
    const crossing = multiplyDecimals(size, buying ? subtractDecimals(price, middle) : subtractDecimals(middle, price));
    state.orders += 1;
    state.traded = addDecimals(state.traded, money(traded));
    state.fees = addDecimals(state.fees, fee);
    state.crossing = addDecimals(state.crossing, money(crossing));
    state.cash = subtractDecimals(state.cash, fee);
    return fee;
  }
}
