import {
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  roundToSignificant,
  subtractDecimals,
  type DecimalString,
  type PerpQuote,
} from '@defigents/core';
import {
  closingPrices,
  FundingBook,
  legsOf,
  money,
  newFundingBook,
  openingPrices,
  type FundingBookState,
  type FundingPosition,
  type PairBooks,
  type PairPrices,
} from './book.ts';
import {
  FUNDING_RULES,
  FUNDING_THRESHOLDS,
  FUNDING_VENUE_TERMS,
  type FundingObjective,
  type FundingTrialConfig,
  type FundingVenue,
} from './config.ts';
import {
  fundingCandidates,
  priceGap,
  quoteKey,
  yearlyCost,
  yearlySpread,
  type FundingCandidate,
  type FundingPair,
} from './pairs.ts';

/**
 * A funding trial step by step (ADR 0045): the hours of funding paid, the prices followed, the
 * margins kept up, and once a day which pairs to leave and which to open. Whoever runs it reads the
 * venues and saves the state; nothing here waits for anything.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** After a longer stop of the worker the older hours are not paid. */
const MAX_HOURS = 168;
const ZERO = decimal('0');
const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;

export interface FundingTrialState {
  readonly book: FundingBookState;
  /** Start of the last hour of funding paid. */
  fundedHour: number;
  /** The UTC day of the last review of the pairs. */
  reviewedDay: number | null;
  /** Hours paid at the venue's current rate because their own was not read. */
  estimatedHours: number;
  /** The best pairs at the last review, for whoever looks. */
  candidates: FundingCandidate[];
}

export const CLOSE_REASONS = ['stopped', 'margin', 'gap', 'delisted', 'spread'] as const;
export type FundingCloseReason = (typeof CLOSE_REASONS)[number];

const REASON_TEXT: Readonly<Record<FundingCloseReason, string>> = {
  stopped: 'the trial was stopped',
  margin: 'a venue ran short of margin',
  gap: 'the prices of the two venues came apart',
  delisted: 'a venue closed the market',
  spread: 'the difference in funding shrank',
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

const KEPT_CANDIDATES = 10;

export function newFundingTrial(config: FundingTrialConfig, at: number): FundingTrialState {
  return {
    book: newFundingBook(config),
    fundedHour: Math.floor(at / HOUR) * HOUR - HOUR,
    reviewedDay: null,
    estimatedHours: 0,
    candidates: [],
  };
}

const signed = (amount: DecimalString): string => {
  const rounded = roundDecimal(amount, 2);
  return rounded.startsWith('-') ? rounded : `+${rounded}`;
};
const yearly = (rate: number): string => `${(rate * 100).toFixed(1)}% a year`;
const nameOf = (venue: FundingVenue): string => FUNDING_VENUE_TERMS[venue].name;
const pairOf = (p: FundingPosition): FundingPair => ({ coin: p.coin, short: p.short.venue, long: p.long.venue });

export class FundingTrial {
  readonly #state: FundingTrialState;
  readonly #config: FundingTrialConfig;
  readonly #book: FundingBook;

  /** Works on `state` in place. */
  constructor(state: FundingTrialState, config: FundingTrialConfig) {
    this.#state = state;
    this.#config = config;
    this.#book = new FundingBook(state.book);
  }

  get book(): FundingBook {
    return this.#book;
  }

  get objective(): FundingObjective {
    return this.#config.objective;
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
    for (const position of this.#book.positions) {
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

  /** Brings a venue back to the margin its positions opened with, as far as the others can spare. */
  #fill(venue: FundingVenue): FundingEvent[] {
    const events: FundingEvent[] = [];
    const donors = this.#book.venues
      .filter((v) => v !== venue)
      .sort((a, b) => compareDecimals(this.#book.freeOn(b), this.#book.freeOn(a)));
    for (const donor of donors) {
      const need = subtractDecimals(FUNDING_RULES.transferCost, this.#book.freeOn(venue));
      const free = this.#book.freeOn(donor);
      const amount = money(compareDecimals(free, need) < 0 ? free : need);
      // Moving less than a few times its cost is not worth it.
      if (compareDecimals(amount, multiplyDecimals(FUNDING_RULES.transferCost, decimal('5'))) < 0) break;
      this.#book.transfer(donor, venue, amount);
      events.push({
        kind: 'transfer',
        message: `Moved ${roundDecimal(amount, 2)} USDC from ${nameOf(donor)} to ${nameOf(venue)} for margin`,
        details: { from: donor, to: venue, amount },
      });
    }
    return events;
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

  /** The pairs are reviewed once a UTC day: more often, the costs eat the difference (research 09). */
  isReviewDue(now: number): boolean {
    return this.#state.reviewedDay !== Math.floor(now / DAY);
  }

  /** The pairs whose difference shrank; one that is not known any more is kept. */
  faded(averages: ReadonlyMap<string, number>): FundingClosing[] {
    const { stay } = FUNDING_THRESHOLDS[this.#config.objective];
    return this.#book.positions
      .filter((position) => (yearlySpread(pairOf(position), averages) ?? Infinity) < stay)
      .map((position) => ({ position, reason: 'spread' }));
  }

  /** The pairs to try to open, the best first; marks the day as reviewed. */
  review(averages: ReadonlyMap<string, number>, quotes: Quotes, now: number): readonly FundingCandidate[] {
    const { objective, venues } = this.#config;
    const found = fundingCandidates({ objective, venues, averages, quotes });
    this.#state.reviewedDay = Math.floor(now / DAY);
    this.#state.candidates = found.slice(0, KEPT_CANDIDATES);
    return found;
  }

  /** The coins to take on both legs of a pair, or null when there is no room for it. */
  sizeFor(pair: FundingPair, quotes: Quotes): DecimalString | null {
    const { positions } = this.#book;
    if (positions.length >= FUNDING_RULES.slots || positions.some((p) => p.coin === pair.coin)) return null;
    const invested = multiplyDecimals(this.#config.capital, FUNDING_RULES.invested);
    const notional = divideDecimals(invested, decimal(String(FUNDING_RULES.slots)), 6) ?? ZERO;
    const margin = divideDecimals(notional, decimal(String(FUNDING_RULES.leverage)), 6) ?? ZERO;
    if ([pair.short, pair.long].some((v) => compareDecimals(this.#book.freeOn(v), margin) < 0)) return null;
    const mark = quotes.get(quoteKey(pair.short, pair.coin))?.mark;
    const size = mark === undefined ? undefined : divideDecimals(notional, mark, 12);
    return size === undefined ? null : roundToSignificant(size, SIZE_DIGITS, SIZE_DECIMALS, 'down');
  }

  /** Opens a pair at the books' prices, if what they cost leaves it worth holding. */
  open(candidate: FundingCandidate, size: DecimalString, books: PairBooks, now: number): FundingEvent {
    const { coin, short, long, spread } = candidate;
    const name = `${coin}, short on ${nameOf(short)} and long on ${nameOf(long)}`;
    const skipped = (why: string): FundingEvent => ({
      kind: 'skipped',
      message: `Left out ${name}: ${why}`,
      details: { coin, short, long, spread },
    });
    const fill = openingPrices(books, size);
    const back = closingPrices(books, size);
    if (fill === undefined || back === undefined) return skipped('the order book is too thin');
    const net = candidate.net - yearlyCost(crossingCost(fill, back));
    if (net < FUNDING_THRESHOLDS[this.#config.objective].enter) {
      return skipped(`the order book leaves ${yearly(net)} after costs`);
    }
    this.#book.open(candidate, size, fill, now);
    return {
      kind: 'opened',
      message: `Opened ${name}: ${yearly(spread)} of funding, ${yearly(net)} after costs`,
      details: { coin, short, long, size, spread, net, shortPrice: fill.short, longPrice: fill.long },
    };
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
    return {
      kind: 'closed',
      message:
        `Closed ${coin}, ${REASON_TEXT[reason]}: ${signed(result.net)} USDC ` +
        `(funding ${signed(result.funding)}, prices ${signed(result.price)}, fees ${signed(subtractDecimals(ZERO, result.fees))})`,
      details: { ...details, ...result },
    };
  }

  /** What the trial made so far, over its capital. */
  result(): DecimalString {
    return subtractDecimals(this.#book.equity(), this.#config.capital);
  }

  /** The last word of a trial with nothing left open. */
  finish(): FundingEvent {
    const result = this.result();
    return { kind: 'stopped', message: `Stopped: ${signed(result)} USDC in all`, details: { result } };
  }
}

/** What going in and out of both books costs, as a fraction of the position. */
function crossingCost(fill: PairPrices, back: PairPrices): number {
  const short = 1 - Number(fill.short) / Number(back.short);
  const long = Number(fill.long) / Number(back.long) - 1;
  return short + long;
}
