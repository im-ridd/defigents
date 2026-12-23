import type { DecimalString, PerpBook, PerpQuoteProvider } from '@defigents/core';
import type { FundingTrialStep } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import {
  FUNDING_RULES,
  FundingTrial,
  knownAverages,
  newFundingTrial,
  parseFundingTrialConfig,
  quoteKey,
  type FundingAverage,
  type FundingCandidate,
  type FundingClosing,
  type FundingEvent,
  type FundingPair,
  type FundingTrialConfig,
  type FundingTrialState,
  type FundingVenue,
  type PairBooks,
  type Quotes,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * The simulated funding bots (Agents 5-1, ADR 0045): every hour the funding paid, the prices and the
 * margins; once a day which pairs to leave and to open, at the prices of the venues' real books. No
 * account and no key: the money is simulated.
 */

const HOUR = 3_600_000;
/** Pairs tried at a review, at most: each one reads two order books. */
const MAX_TRIES = 12;
/** From this hour of the UTC day the pairs are reviewed even if a venue does not answer. */
const REVIEW_ANYWAY_HOUR = 6;

export interface OpenFundingTrial {
  readonly id: string;
  readonly config: unknown;
  /** The operator asked to close it. */
  readonly stopping: boolean;
  /** Null before its first step. */
  readonly state: FundingTrialState | null;
}

/** The funding a venue paid on a coin for the hour starting at `hour`. */
export interface PaidFunding {
  readonly venue: FundingVenue;
  readonly coin: string;
  readonly hour: number;
  readonly rate: DecimalString;
}

export interface FundingTrialStore {
  open(): Promise<OpenFundingTrial[]>;
  /** The mean funding by venue and coin over the hours after `since`, up to `until`. */
  averages(venues: readonly FundingVenue[], since: Date, until: Date): Promise<FundingAverage[]>;
  paid(venues: readonly FundingVenue[], coins: readonly string[], since: Date, until: Date): Promise<PaidFunding[]>;
  /** False when the trial ended meanwhile. */
  save(id: string, step: FundingTrialStep): Promise<boolean>;
}

export interface FundingTrialDependencies {
  readonly venues: readonly PerpQuoteProvider[];
  readonly store: FundingTrialStore;
  readonly clock: Clock;
}

/** What the venues said at this step, the same for every trial. */
interface Market {
  readonly now: number;
  /** The last hour that ended. */
  readonly lastHour: Date;
  readonly quotes: Quotes;
  readonly answered: ReadonlySet<string>;
  readonly averages: () => Promise<ReadonlyMap<string, number>>;
  readonly books: (pair: FundingPair) => Promise<PairBooks | undefined>;
}

/** The value of `read`, asked once. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => (value ??= read());
}

export class FundingTrialRunner {
  readonly #deps: FundingTrialDependencies;
  #running: Promise<unknown> = Promise.resolve();

  constructor(deps: FundingTrialDependencies) {
    this.#deps = deps;
  }

  /** Steps every open trial, one run after the other; returns how many were saved. */
  step(): Promise<number> {
    const run = this.#running.then(() => this.#stepAll());
    this.#running = run.catch(() => undefined);
    return run;
  }

  /** Each trial on its own: one failing leaves the others, the job still fails at the end. */
  async #stepAll(): Promise<number> {
    const trials = await this.#deps.store.open();
    if (trials.length === 0) return 0;
    const failures: unknown[] = [];
    const market = await this.#readMarket(failures);
    let saved = 0;
    for (const trial of trials) {
      try {
        saved += (await this.#stepOne(trial, market)) ? 1 : 0;
      } catch (error) {
        failures.push(error);
        log.warn('funding trial failed', { trial: trial.id, error: errorText(error) });
      }
    }
    if (failures.length > 0) throw failures[0];
    return saved;
  }

  async #readMarket(failures: unknown[]): Promise<Market> {
    const { venues, store, clock } = this.#deps;
    const answers = await Promise.all(
      venues.map(async (provider) => {
        try {
          return { venue: provider.venue, quotes: await provider.quotes() };
        } catch (error) {
          failures.push(error);
          log.warn('funding venue failed', { venue: provider.venue, error: errorText(error) });
          return undefined;
        }
      }),
    );
    const read = answers.filter((a) => a !== undefined);
    const now = clock.now();
    const lastHour = new Date(Math.floor(now / HOUR) * HOUR - HOUR);
    const known = venues.map((v) => v.venue as FundingVenue);
    return {
      now,
      lastHour,
      quotes: new Map(read.flatMap((a) => a.quotes.map((q) => [quoteKey(q.venue, q.coin), q]))),
      answered: new Set(read.map((a) => a.venue)),
      averages: once(async () => {
        const since = new Date(lastHour.getTime() - FUNDING_RULES.lookbackHours * HOUR);
        return knownAverages(await store.averages(known, since, lastHour));
      }),
      books: this.#bookReader(),
    };
  }

  /** The books of a pair, each read once per step; undefined when a venue does not give its own. */
  #bookReader(): Market['books'] {
    const read = new Map<string, Promise<PerpBook>>();
    const bookOf = (venue: string, coin: string): Promise<PerpBook> => {
      const key = quoteKey(venue, coin);
      const provider = this.#deps.venues.find((v) => v.venue === venue);
      if (provider === undefined) throw new Error(`No funding venue ${venue}`);
      const book = read.get(key) ?? provider.book(coin);
      read.set(key, book);
      return book;
    };
    return async ({ coin, short, long }) => {
      try {
        const [shortBook, longBook] = await Promise.all([bookOf(short, coin), bookOf(long, coin)]);
        return { short: shortBook, long: longBook };
      } catch (error) {
        log.warn('funding order book failed', { coin, short, long, error: errorText(error) });
        return undefined;
      }
    };
  }

  async #stepOne(row: OpenFundingTrial, market: Market): Promise<boolean> {
    const config = parseFundingTrialConfig(row.config);
    const state = row.state ?? newFundingTrial(config, market.now);
    const trial = new FundingTrial(state, config);
    await this.#payFunding(trial, state, config, market);
    trial.follow(market.quotes);
    const events = row.stopping
      ? await closeAll(trial.everything('stopped'), trial, market)
      : await keepUp(trial, config, market);
    const stopped = row.stopping && trial.book.positions.length === 0;
    if (stopped) events.push(trial.finish());
    const step = { at: new Date(market.now), state, equity: trial.book.equity(), stopped, events };
    return this.#deps.store.save(row.id, step);
  }

  async #payFunding(
    trial: FundingTrial,
    state: FundingTrialState,
    config: FundingTrialConfig,
    market: Market,
  ): Promise<void> {
    const coins = [...new Set(trial.book.positions.map((p) => p.coin))];
    const since = new Date(state.fundedHour);
    const rows = coins.length === 0 ? [] : await this.#deps.store.paid(config.venues, coins, since, market.lastHour);
    const keyOf = (venue: string, coin: string, hour: number): string => `${quoteKey(venue, coin)}/${String(hour)}`;
    const rates = new Map(rows.map((r) => [keyOf(r.venue, r.coin, r.hour), r.rate]));
    trial.payFunding((venue, coin, hour) => rates.get(keyOf(venue, coin, hour)), market.quotes, market.now);
  }
}

async function closeAll(
  closings: readonly FundingClosing[],
  trial: FundingTrial,
  market: Market,
): Promise<FundingEvent[]> {
  const events: FundingEvent[] = [];
  for (const closing of closings) {
    const { coin, short, long } = closing.position;
    events.push(trial.close(closing, await market.books({ coin, short: short.venue, long: long.venue })));
  }
  return events;
}

/** A running trial: its margins, the pairs that cannot be kept and, once a day, the review. */
async function keepUp(trial: FundingTrial, config: FundingTrialConfig, market: Market): Promise<FundingEvent[]> {
  const events = trial.topUp();
  const unsafe = trial.unsafe(market.quotes, market.answered);
  events.push(...(await closeAll(unsafe, trial, market)));
  if (!trial.isReviewDue(market.now) || !canReview(config, market)) return events;
  const averages = await market.averages();
  const tried = new Set(unsafe.map((c) => c.position.id));
  const faded = trial.faded(averages).filter((c) => !tried.has(c.position.id));
  events.push(...(await closeAll(faded, trial, market)));
  events.push(...(await openBest(trial, trial.review(averages, market.quotes, market.now), market)));
  return events;
}

/** The review compares the venues: it waits for the ones that do not answer, but not the whole day. */
function canReview(config: FundingTrialConfig, { answered, now }: Market): boolean {
  return config.venues.every((v) => answered.has(v)) || new Date(now).getUTCHours() >= REVIEW_ANYWAY_HOUR;
}

async function openBest(
  trial: FundingTrial,
  candidates: readonly FundingCandidate[],
  market: Market,
): Promise<FundingEvent[]> {
  const events: FundingEvent[] = [];
  for (const candidate of candidates) {
    if (events.length >= MAX_TRIES) break;
    const size = trial.sizeFor(candidate, market.quotes);
    if (size === null) continue;
    const books = await market.books(candidate);
    if (books === undefined) continue;
    events.push(trial.open(candidate, size, books, market.now));
  }
  return events;
}
