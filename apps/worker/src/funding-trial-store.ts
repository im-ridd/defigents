import { decimal } from '@defigents/core';
import {
  hourlyFunding,
  meanFunding,
  openFundingTrials,
  saveFundingStep,
  type Database,
  type FundingTrialStep,
} from '@defigents/db';
import { FUNDING_VENUES, type FundingAverage, type FundingTrialState, type FundingVenue } from '@defigents/strategies';
import type { FundingTrialStore, OpenFundingTrial, PaidFunding } from './jobs/funding-trials.ts';

function venueOf(value: string): FundingVenue {
  const venue = FUNDING_VENUES.find((v) => v === value);
  if (venue === undefined) throw new Error(`Unknown funding venue: ${value}`);
  return venue;
}

/** FundingTrialStore on Postgres: the `funding_trials` tables and the `funding` series of the venues. */
export class PostgresFundingTrialStore implements FundingTrialStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async open(): Promise<OpenFundingTrial[]> {
    const rows = await openFundingTrials(this.#db);
    return rows.map((row) => ({
      id: row.id,
      config: row.config,
      stopping: row.status === 'stopping',
      // Written only by this worker, through `save`.
      state: row.state as FundingTrialState | null,
    }));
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
    return saveFundingStep(this.#db, id, step);
  }
}
