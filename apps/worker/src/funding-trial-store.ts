import { decimal } from '@defigents/core';
import {
  hourlyFunding,
  meanFunding,
  openCoinBaskets,
  openFundingTrials,
  openIchimokuTrials,
  openPointsPlans,
  postLimitProbe,
  settleLimitProbe,
  waitingLimitProbes,
  type Database,
  type FundingTrialRow,
  type FundingTrialStep,
} from '@defigents/db';
import {
  FUNDING_VENUES,
  type CoinBasketState,
  type FundingAverage,
  type FundingTrialState,
  type FundingVenue,
  type HeldPairsState,
  type IchimokuState,
  type LimitOutcome,
  type SavedPointsPlan,
  type PostedPair,
} from '@defigents/strategies';
import type { CoinBasketStore, OpenCoinBasket } from './jobs/coin-baskets.ts';
import type { IchimokuStore, OpenIchimokuTrial } from './jobs/ichimoku.ts';
import type { LimitProbeStore, WaitingProbe } from './jobs/limit-probes.ts';
import type {
  FundingTrialStore,
  OpenFundingTrial,
  OpenPointsPlan,
  OpenRow,
  PaidFunding,
} from './jobs/funding-trials.ts';
import { saveAndTellStep } from './trial-news.ts';

function venueOf(value: string): FundingVenue {
  const venue = FUNDING_VENUES.find((v) => v === value);
  if (venue === undefined) throw new Error(`Unknown funding venue: ${value}`);
  return venue;
}

const openRow = <State>(row: FundingTrialRow): OpenRow<State> => ({
  id: row.id,
  config: row.config,
  stopping: row.status === 'stopping',
  // Written only by this worker, through `save`.
  state: row.state as State | null,
});

/**
 * The coins of the pairs open now, in the trials and in the points plans: their funding goes on being
 * recorded when they are no longer among the most traded, or nobody would know when to close them.
 */
export async function heldFundingCoins(db: Database): Promise<string[]> {
  const rows = [...(await openFundingTrials(db)), ...(await openPointsPlans(db))];
  const held = rows.flatMap((row) => openRow<HeldPairsState>(row).state?.book.positions ?? []);
  return [...new Set(held.map((p) => p.coin))];
}

/** FundingTrialStore on Postgres: the `funding_trials` tables and the `funding` series of the venues. */
export class PostgresFundingTrialStore implements FundingTrialStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async open(): Promise<OpenFundingTrial[]> {
    return (await openFundingTrials(this.#db)).map((row) => openRow<FundingTrialState>(row));
  }

  async openPlans(): Promise<OpenPointsPlan[]> {
    return (await openPointsPlans(this.#db)).map((row) => openRow<SavedPointsPlan>(row));
  }

  async averages(venues: readonly FundingVenue[], since: Date, until: Date): Promise<FundingAverage[]> {
    const rows = await meanFunding(this.#db, venues, since, until);
    return rows.map((r) => ({ venue: venueOf(r.venue), coin: r.coin, rate: Number(r.rate), hours: r.hours }));
  }

  async paid(
    venues: readonly FundingVenue[],
    coins: readonly string[],
    since: Date,
    until: Date,
  ): Promise<PaidFunding[]> {
    const rows = await hourlyFunding(this.#db, venues, coins, since, until);
    return rows.map((r) => ({
      venue: venueOf(r.venue),
      coin: r.coin,
      hour: r.hour.getTime(),
      rate: decimal(r.rate),
    }));
  }

  save(id: string, step: FundingTrialStep): Promise<boolean> {
    return saveAndTellStep(this.#db, id, step);
  }
}

/** CoinBasketStore on Postgres: the tables of the funding trials. */
export class PostgresCoinBasketStore implements CoinBasketStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async openBaskets(): Promise<OpenCoinBasket[]> {
    return (await openCoinBaskets(this.#db)).map((row) => openRow<CoinBasketState>(row));
  }

  save(id: string, step: FundingTrialStep): Promise<boolean> {
    return saveAndTellStep(this.#db, id, step);
  }
}

/** IchimokuStore on Postgres: the same tables. */
export class PostgresIchimokuStore implements IchimokuStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async openTrials(): Promise<OpenIchimokuTrial[]> {
    return (await openIchimokuTrials(this.#db)).map((row) => openRow<IchimokuState>(row));
  }

  save(id: string, step: FundingTrialStep): Promise<boolean> {
    return saveAndTellStep(this.#db, id, step);
  }
}

/** LimitProbeStore on Postgres: `funding_limit_probes`. */
export class PostgresLimitProbeStore implements LimitProbeStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async waiting(): Promise<WaitingProbe[]> {
    // Written only by this worker, through `post`.
    return (await waitingLimitProbes(this.#db)).map((p) => ({ id: p.id, posted: p.posted as PostedPair }));
  }

  post(id: string, posted: PostedPair): Promise<boolean> {
    return postLimitProbe(this.#db, id, new Date(posted.postedAt), posted);
  }

  settle(id: string, outcome: LimitOutcome | null): Promise<boolean> {
    return settleLimitProbe(this.#db, id, outcome);
  }
}
