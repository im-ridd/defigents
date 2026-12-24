import {
  compareDecimals,
  decimal,
  roundDecimal,
  subtractDecimals,
  type DecimalString,
  type PerpQuote,
} from '@defigents/core';
import {
  closingPrices,
  FundingBook,
  legsOf,
  money,
  type FundingBookState,
  type FundingPosition,
  type PairBooks,
  type PairPrices,
} from './book.ts';
import { FUNDING_RULES, FUNDING_VENUE_TERMS, type FundingVenue } from './config.ts';
import { priceGap, quoteKey } from './pairs.ts';

/**
 * Pairs held on two venues at once, hour after hour: what a funding trial (ADR 0045) and a points plan
 * (ADR 0047) share. The hours of funding paid, the prices followed, the margins kept up and the pairs
 * that cannot be kept; which pairs to open and when is up to each of them.
 */

const HOUR = 3_600_000;
/** After a longer stop of the worker the older hours are not paid. */
const MAX_HOURS = 168;
const ZERO = decimal('0');

export interface HeldPairsState {
  readonly book: FundingBookState;
  /** Start of the last hour of funding paid. */
  fundedHour: number;
  /** Hours paid at the venue's current rate because their own was not read. */
  estimatedHours: number;
}

export type FundingCloseReason =
  | 'stopped'
  | 'margin'
  | 'gap'
  | 'delisted'
  /** Only a trial closes for these... */
  | 'spread'
  /** ...and only a plan for these. */
  | 'round'
  | 'budget'
  | 'ended';

const REASON_TEXT: Readonly<Record<Exclude<FundingCloseReason, 'stopped'>, string>> = {
  margin: 'a venue ran short of margin',
  gap: 'the prices of the two venues came apart',
  delisted: 'a venue closed the market',
  spread: 'the difference in funding shrank',
  round: 'a new round began',
  budget: 'the plan reached its maximum cost',
  ended: 'the plan came to its end',
};

export interface FundingClosing {
  readonly position: FundingPosition;
  readonly reason: FundingCloseReason;
}

export type FundingEventKind = 'started' | 'stopped' | 'opened' | 'closed' | 'transfer' | 'skipped' | 'error';

export interface FundingEvent {
  readonly kind: FundingEventKind;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export type Quotes = ReadonlyMap<string, PerpQuote>;
/** The rate a venue paid on a coin in the hour starting at `hour`. */
export type PaidRate = (venue: FundingVenue, coin: string, hour: number) => DecimalString | undefined;

export const signed = (amount: DecimalString): string => {
  const rounded = roundDecimal(amount, 2);
  return rounded.startsWith('-') ? rounded : `+${rounded}`;
};
export const yearly = (rate: number): string => `${(rate * 100).toFixed(1)}% a year`;
export const nameOf = (venue: FundingVenue): string => FUNDING_VENUE_TERMS[venue].name;

/** Who holds the pairs: how the texts call it, and the money it started with. */
export interface PairsHolder {
  readonly name: 'trial' | 'plan';
  readonly capital: DecimalString;
}

export class HeldPairs {
  readonly #state: HeldPairsState;
  readonly #holder: PairsHolder;
  readonly #book: FundingBook;

  /** Works on `state` in place. */
  constructor(state: HeldPairsState, holder: PairsHolder) {
    this.#state = state;
    this.#holder = holder;
    this.#book = new FundingBook(state.book);
  }

  get book(): FundingBook {
    return this.#book;
  }

  /**
   * Pays the hours that ended since the last one paid. A venue pays at the end of the hour whoever
   * holds the position then, so an hour that ended before a position opened owes it nothing.
   */
  payFunding(paid: PaidRate, quotes: Quotes, now: number): void {
    const last = Math.floor(now / HOUR) * HOUR - HOUR;
    const first = Math.max(this.#state.fundedHour + HOUR, last - (MAX_HOURS - 1) * HOUR);
    for (let hour = first; hour <= last; hour += HOUR) {
      for (const position of this.#book.positions) {
        if (position.openedAt < hour + HOUR) this.#payHour(position, hour, paid, quotes);
      }
    }
    this.#state.fundedHour = Math.max(this.#state.fundedHour, last);
  }

  #payHour(position: FundingPosition, hour: number, paid: PaidRate, quotes: Quotes): void {
    for (const leg of legsOf(position)) {
      const own = paid(leg.venue, position.coin, hour);
      if (own === undefined) this.#state.estimatedHours += 1;
      this.#book.accrue(position, leg, own ?? quotes.get(quoteKey(leg.venue, position.coin))?.funding ?? ZERO);
    }
  }

  /** Follows the venues' prices; a leg without one keeps its last. */
  follow(quotes: Quotes): void {
    this.followOnly(quotes, this.#book.positions);
  }

  protected followOnly(quotes: Quotes, positions: readonly FundingPosition[]): void {
    for (const position of positions) {
      for (const leg of legsOf(position)) leg.mark = quotes.get(quoteKey(leg.venue, position.coin))?.mark ?? leg.mark;
    }
  }

  /** Tops up the venues short of margin with what is free elsewhere. */
  topUp(): FundingEvent[] {
    return this.#book.venues.flatMap((venue) => {
      const margin = this.#book.marginOn(venue);
      return margin !== undefined && margin < FUNDING_RULES.topUpBelow ? this.#fill(venue) : [];
    });
  }

  /** Brings a venue back to the margin its positions opened with, as far as the money elsewhere goes. */
  #fill(venue: FundingVenue): FundingEvent[] {
    const events: FundingEvent[] = [];
    const missing = subtractDecimals(ZERO, this.#book.freeOn(venue));
    const { aside } = this.#book;
    const put = this.put(venue, compareDecimals(aside, missing) < 0 ? aside : missing);
    if (put !== undefined) events.push(put);
    if (compareDecimals(this.#book.freeOn(venue), ZERO) >= 0) return events;
    const donors = this.#book.venues
      .filter((v) => v !== venue)
      .sort((a, b) => compareDecimals(this.#book.freeOn(b), this.#book.freeOn(a)));
    for (const donor of donors) {
      const need = subtractDecimals(FUNDING_RULES.transferCost, this.#book.freeOn(venue));
      const free = this.#book.freeOn(donor);
      const moved = this.move(donor, venue, compareDecimals(free, need) < 0 ? free : need);
      if (moved === undefined) break;
      events.push(moved);
    }
    return events;
  }

  /** Puts on a venue money that was on none; undefined when it is too little to bother. */
  protected put(to: FundingVenue, wanted: DecimalString): FundingEvent | undefined {
    const amount = money(wanted);
    if (compareDecimals(amount, FUNDING_RULES.worthMoving) < 0) return undefined;
    this.#book.deposit(to, amount);
    return {
      kind: 'transfer',
      message: `Put ${roundDecimal(amount, 2)} USDC on ${nameOf(to)} for margin`,
      details: { to, amount },
    };
  }

  /** Moves margin between two venues; undefined when it is too little to be worth what it costs. */
  protected move(from: FundingVenue, to: FundingVenue, wanted: DecimalString): FundingEvent | undefined {
    const amount = money(wanted);
    if (compareDecimals(amount, FUNDING_RULES.worthMoving) < 0) return undefined;
    this.#book.transfer(from, to, amount);
    return {
      kind: 'transfer',
      message: `Moved ${roundDecimal(amount, 2)} USDC from ${nameOf(from)} to ${nameOf(to)} for margin`,
      details: { from, to, amount },
    };
  }

  /** The positions that cannot be kept, whatever they earn. `answered`: the venues read just now. */
  unsafe(quotes: Quotes, answered: ReadonlySet<string>): FundingClosing[] {
    const starved = new Set(this.#book.venues.filter((v) => this.#isStarved(v)));
    const danger = (position: FundingPosition): FundingCloseReason | null => {
      const legs = legsOf(position);
      if (legs.some((l) => answered.has(l.venue) && !quotes.has(quoteKey(l.venue, position.coin)))) return 'delisted';
      if (legs.some((l) => starved.has(l.venue))) return 'margin';
      return priceGap(position.short.mark, position.long.mark) > FUNDING_RULES.maxHeldGap ? 'gap' : null;
    };
    return this.#book.positions.flatMap((position) => {
      const reason = danger(position);
      return reason === null ? [] : [{ position, reason }];
    });
  }

  #isStarved(venue: FundingVenue): boolean {
    const margin = this.#book.marginOn(venue);
    return margin !== undefined && margin < FUNDING_RULES.closeBelow;
  }

  everything(reason: FundingCloseReason): FundingClosing[] {
    return this.#book.positions.map((position) => ({ position, reason }));
  }

  /**
   * Closes a pair at the books' prices. A market its venue closed settles at the last prices; any
   * other without enough in the book stays open until the next step.
   */
  close({ position, reason }: FundingClosing, books: PairBooks | undefined): FundingEvent {
    const { coin, short, long } = position;
    const last: PairPrices = { short: short.mark, long: long.mark };
    const fill = (books && closingPrices(books, position.size)) ?? (reason === 'delisted' ? last : undefined);
    const details = { coin, short: short.venue, long: long.venue, reason };
    if (fill === undefined) {
      return { kind: 'error', message: `Could not close ${coin}: no order book to close it in`, details };
    }
    const result = this.#book.close(position, fill);
    const why = reason === 'stopped' ? `the ${this.#holder.name} was stopped` : REASON_TEXT[reason];
    return {
      kind: 'closed',
      message:
        `Closed ${coin}, ${why}: ${signed(result.net)} USDC ` +
        `(funding ${signed(result.funding)}, prices ${signed(result.price)}, fees ${signed(subtractDecimals(ZERO, result.fees))})`,
      details: { ...details, ...result },
    };
  }

  /** What was made so far, over the money it started with. */
  result(): DecimalString {
    return subtractDecimals(this.#book.equity(), this.#holder.capital);
  }

  /** The last word, with nothing left open. */
  finish(): FundingEvent {
    const result = this.result();
    return { kind: 'stopped', message: `Stopped: ${signed(result)} USDC in all`, details: { result } };
  }
}
