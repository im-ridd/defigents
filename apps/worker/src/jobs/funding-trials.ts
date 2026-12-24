import type { DecimalString, PerpQuoteProvider } from '@defigents/core';
import type { FundingTrialStep } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import {
  FundingTrial,
  newFundingTrial,
  parseFundingTrialConfig,
  parsePointsPlanConfig,
  planVenues,
  PointsPlan,
  pointsPlanState,
  quoteKey,
  TRIAL_VENUES,
  type FundingAverage,
  type FundingCandidate,
  type FundingEvent,
  type FundingTrialConfig,
  type FundingTrialState,
  type FundingVenue,
  type HeldPairs,
  type HeldPairsState,
  type SavedPointsPlan,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';
import { closeAll, readMarket, type Market } from './funding-market.ts';
import { keepUpPlan } from './points-plans.ts';

/**
 * The simulated funding bots (Agents 5-1, ADR 0045): every hour the funding paid, the prices and the
 * margins; once a day which pairs to leave and to open, at the prices of the venues' real books. No
 * account and no key: the money is simulated. The points plans (ADR 0047) take the same steps.
 */

/** Pairs tried at a review, at most: each one reads two order books. */
const MAX_TRIES = 12;
/** From this hour of the UTC day the pairs are reviewed even if a venue does not answer. */
const REVIEW_ANYWAY_HOUR = 6;

export interface OpenRow<State> {
  readonly id: string;
  readonly config: unknown;
  /** The operator asked to close it. */
  readonly stopping: boolean;
  /** Null before its first step. */
  readonly state: State | null;
}
export type OpenFundingTrial = OpenRow<FundingTrialState>;
export type OpenPointsPlan = OpenRow<SavedPointsPlan>;

/** The funding a venue paid on a coin for the hour starting at `hour`. */
export interface PaidFunding {
  readonly venue: FundingVenue;
  readonly coin: string;
  readonly hour: number;
  readonly rate: DecimalString;
}

export interface FundingTrialStore {
  /** The trials, without the points plans they share their tables with. */
  open(): Promise<OpenFundingTrial[]>;
  openPlans(): Promise<OpenPointsPlan[]>;
  /** The mean funding by venue and coin over the hours after `since`, up to `until`. */
  averages(venues: readonly FundingVenue[], since: Date, until: Date): Promise<FundingAverage[]>;
  paid(venues: readonly FundingVenue[], coins: readonly string[], since: Date, until: Date): Promise<PaidFunding[]>;
  /** False when the trial or the plan ended meanwhile. */
  save(id: string, step: FundingTrialStep): Promise<boolean>;
}

export interface FundingTrialDependencies {
  readonly venues: readonly PerpQuoteProvider[];
  readonly store: FundingTrialStore;
  readonly clock: Clock;
}

/** A trial or a plan as a step sees it. */
interface Stepped {
  readonly pairs: HeldPairs;
  readonly state: HeldPairsState;
  readonly venues: readonly FundingVenue[];
  readonly keepUp: () => Promise<FundingEvent[]>;
  /** Whether it is closing for good on its own. */
  readonly isEnding: () => boolean;
}

export class FundingTrialRunner {
  readonly #deps: FundingTrialDependencies;
  #running: Promise<unknown> = Promise.resolve();

  constructor(deps: FundingTrialDependencies) {
    this.#deps = deps;
  }

  /** Steps every open trial and plan, one run after the other; returns how many were saved. */
  step(): Promise<number> {
    const run = this.#running.then(() => this.#stepAll());
    this.#running = run.catch(() => undefined);
    return run;
  }

  /** Each one on its own: one failing leaves the others, the job still fails at the end. */
  async #stepAll(): Promise<number> {
    const { venues, store, clock } = this.#deps;
    const trials = await store.open();
    const plans = await store.openPlans();
    if (trials.length + plans.length === 0) return 0;
    const failures: unknown[] = [];
    // A plan whose configuration cannot be read says so in its own step.
    const asked = new Set<string>([
      ...(trials.length > 0 ? TRIAL_VENUES : []),
      ...plans.flatMap((p) => planVenues(p.config).all),
    ]);
    const sources = {
      venues: venues.filter((v) => asked.has(v.venue)),
      averages: store.averages.bind(store),
      clock,
    };
    const market = await readMarket(sources, failures);
    let saved = 0;
    const attempt = async (row: OpenRow<unknown>, what: string, open: () => Stepped): Promise<void> => {
      try {
        saved += (await this.#stepOne(row, open(), market)) ? 1 : 0;
      } catch (error) {
        failures.push(error);
        log.warn(`${what} failed`, { id: row.id, error: errorText(error) });
      }
    };
    for (const row of trials) await attempt(row, 'funding trial', () => trialStep(row, market));
    for (const row of plans) await attempt(row, 'points plan', () => planStep(row, market));
    if (failures.length > 0) throw failures[0];
    return saved;
  }

  async #stepOne({ id, stopping }: OpenRow<unknown>, stepped: Stepped, market: Market): Promise<boolean> {
    const { pairs, state } = stepped;
    await this.#payFunding(stepped, market);
    pairs.follow(market.quotes);
    const events = stopping ? await closeAll(pairs.everything('stopped'), pairs, market) : await stepped.keepUp();
    const stopped = (stopping || stepped.isEnding()) && pairs.book.positions.length === 0;
    if (stopped) events.push(pairs.finish());
    const step = { at: new Date(market.now), state, equity: pairs.book.equity(), stopped, events };
    return this.#deps.store.save(id, step);
  }

  async #payFunding({ pairs, state, venues }: Stepped, market: Market): Promise<void> {
    const coins = [...new Set(pairs.book.positions.map((p) => p.coin))];
    const since = new Date(state.fundedHour);
    const rows = coins.length === 0 ? [] : await this.#deps.store.paid(venues, coins, since, market.lastHour);
    const keyOf = (venue: string, coin: string, hour: number): string => `${quoteKey(venue, coin)}/${String(hour)}`;
    const rates = new Map(rows.map((r) => [keyOf(r.venue, r.coin, r.hour), r.rate]));
    pairs.payFunding((venue, coin, hour) => rates.get(keyOf(venue, coin, hour)), market.quotes, market.now);
  }
}

function trialStep(row: OpenFundingTrial, market: Market): Stepped {
  const config = parseFundingTrialConfig(row.config);
  const state = row.state ?? newFundingTrial(config, market.now);
  const pairs = new FundingTrial(state, config);
  return { pairs, state, venues: config.venues, keepUp: () => keepUp(pairs, config, market), isEnding: () => false };
}

function planStep(row: OpenPointsPlan, market: Market): Stepped {
  const config = parsePointsPlanConfig(row.config);
  const state = pointsPlanState(row.state, config, market.now);
  const pairs = new PointsPlan(state, config);
  return {
    pairs,
    state,
    venues: pairs.venues,
    keepUp: () => keepUpPlan(pairs, market),
    isEnding: () => state.ending !== null,
  };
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
