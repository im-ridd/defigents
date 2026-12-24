import {
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundToSignificant,
  type DecimalString,
} from '@defigents/core';
import {
  closingPrices,
  crossingCost,
  newFundingBook,
  openingPrices,
  type FundingPosition,
  type PairBooks,
} from './book.ts';
import { FUNDING_RULES, FUNDING_THRESHOLDS, type FundingObjective, type FundingTrialConfig } from './config.ts';
import {
  HeldPairs,
  nameOf,
  yearly,
  type FundingClosing,
  type FundingEvent,
  type HeldPairsState,
  type Quotes,
} from './held.ts';
import {
  fundingCandidates,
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
const ZERO = decimal('0');
const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;

export interface FundingTrialState extends HeldPairsState {
  /** The UTC day of the last review of the pairs. */
  reviewedDay: number | null;
  /** The best pairs at the last review, for whoever looks. */
  candidates: FundingCandidate[];
}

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

const pairOf = (p: FundingPosition): FundingPair => ({ coin: p.coin, short: p.short.venue, long: p.long.venue });

export class FundingTrial extends HeldPairs {
  readonly #state: FundingTrialState;
  readonly #config: FundingTrialConfig;

  /** Works on `state` in place. */
  constructor(state: FundingTrialState, config: FundingTrialConfig) {
    super(state, { name: 'trial', capital: config.capital });
    this.#state = state;
    this.#config = config;
  }

  get objective(): FundingObjective {
    return this.#config.objective;
  }

  /** The pairs are reviewed once a UTC day: more often, the costs eat the difference (research 09). */
  isReviewDue(now: number): boolean {
    return this.#state.reviewedDay !== Math.floor(now / DAY);
  }

  /** The pairs whose difference shrank; one that is not known any more is kept. */
  faded(averages: ReadonlyMap<string, number>): FundingClosing[] {
    const { stay } = FUNDING_THRESHOLDS[this.#config.objective];
    return this.book.positions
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
    const { positions } = this.book;
    if (positions.length >= FUNDING_RULES.slots || positions.some((p) => p.coin === pair.coin)) return null;
    const invested = multiplyDecimals(this.#config.capital, FUNDING_RULES.invested);
    const notional = divideDecimals(invested, decimal(String(FUNDING_RULES.slots)), 6) ?? ZERO;
    const margin = divideDecimals(notional, decimal(String(FUNDING_RULES.leverage)), 6) ?? ZERO;
    if ([pair.short, pair.long].some((v) => compareDecimals(this.book.freeOn(v), margin) < 0)) return null;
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
    this.book.open(candidate, size, fill, now);
    return {
      kind: 'opened',
      message: `Opened ${name}: ${yearly(spread)} of funding, ${yearly(net)} after costs`,
      details: { coin, short, long, size, spread, net, shortPrice: fill.short, longPrice: fill.long },
    };
  }
}
