import { decimal, type PerpBook, type PerpQuote, type PerpQuoteProvider } from '@defigents/core';
import type { FundingTrialStep } from '@defigents/db';
import type { FundingAverage, FundingTrialState, FundingVenue, SavedPointsPlan } from '@defigents/strategies';
import type {
  FundingTrialStore,
  OpenFundingTrial,
  OpenPointsPlan,
  OpenRow,
  PaidFunding,
} from '../src/jobs/funding-trials.ts';

/** Venues and a store in memory for the steps of the simulated funding bots, trials and points plans. */

const A_YEAR = 8760;

export class FakeVenue implements PerpQuoteProvider {
  readonly id: string;
  readonly venue: FundingVenue;
  mark = '100';
  /** How far the order book is from the mark on each side, as a fraction. */
  away = 0;
  coins = ['SOL'];
  down = false;
  booksDown = false;
  quotesRead = 0;
  booksRead = 0;

  constructor(venue: FundingVenue) {
    this.id = venue;
    this.venue = venue;
  }

  async quotes(): Promise<PerpQuote[]> {
    await Promise.resolve();
    this.quotesRead += 1;
    if (this.down) throw new Error(`${this.venue} is down`);
    return this.coins.map((coin) => ({
      venue: this.venue,
      coin,
      mark: decimal(this.mark),
      funding: decimal('0'),
      volume24h: decimal('9000000'),
      ...(this.venue === 'arch' && { spread: decimal('0') }),
    }));
  }

  async book(): Promise<PerpBook> {
    await Promise.resolve();
    this.booksRead += 1;
    if (this.down || this.booksDown) throw new Error(`${this.venue} is down`);
    const at = (side: 1 | -1) => [
      { price: decimal((Number(this.mark) * (1 + side * this.away)).toFixed(6)), size: decimal('1000') },
    ];
    return { bids: at(-1), asks: at(1) };
  }

  tape(): Promise<never> {
    return Promise.reject(new Error('the bots read no trades'));
  }
}

export class MemoryFundingStore implements FundingTrialStore {
  readonly rows = new Map<string, OpenRow<unknown>>();
  readonly steps: (FundingTrialStep & { readonly id: string })[] = [];
  /** The yearly funding of each coin on every venue but Hyperliquid, where it is zero. */
  yearly: Readonly<Record<string, number>> = { SOL: 0.5 };
  paidRates: PaidFunding[] = [];

  add(id: string, config: unknown, state: unknown = null): void {
    this.rows.set(id, { id, config, stopping: false, state });
  }

  stop(id: string): void {
    const row = this.rows.get(id);
    if (row) this.rows.set(id, { ...row, stopping: true });
  }

  /** The kinds of the events of every step, of one row when asked. */
  kinds(id?: string): string[][] {
    return this.steps.filter((s) => id === undefined || s.id === id).map((s) => s.events.map((e) => e.kind));
  }

  #open(isPlan: boolean): OpenRow<unknown>[] {
    return [...this.rows.values()].filter((r) => 'kind' in (r.config as object) === isPlan);
  }

  open(): Promise<OpenFundingTrial[]> {
    return Promise.resolve(this.#open(false).map((r) => ({ ...r, state: r.state as FundingTrialState | null })));
  }

  openPlans(): Promise<OpenPointsPlan[]> {
    return Promise.resolve(this.#open(true).map((r) => ({ ...r, state: r.state as SavedPointsPlan | null })));
  }

  averages(venues: readonly FundingVenue[]): Promise<FundingAverage[]> {
    const rateOf = (venue: FundingVenue, coin: string): number =>
      venue === 'hyperliquid' ? 0 : (this.yearly[coin] ?? 0) / A_YEAR;
    return Promise.resolve(
      venues.flatMap((venue) =>
        Object.keys(this.yearly).map((coin) => ({ venue, coin, rate: rateOf(venue, coin), hours: 168 })),
      ),
    );
  }

  paid(venues: readonly FundingVenue[], coins: readonly string[], since: Date, until: Date): Promise<PaidFunding[]> {
    const wanted = (r: PaidFunding): boolean =>
      venues.includes(r.venue) && coins.includes(r.coin) && r.hour > since.getTime() && r.hour <= until.getTime();
    return Promise.resolve(this.paidRates.filter(wanted));
  }

  save(id: string, step: FundingTrialStep): Promise<boolean> {
    // As the database does: what comes back is a copy.
    const copy = JSON.parse(JSON.stringify(step)) as FundingTrialStep;
    const row = this.rows.get(id);
    if (row === undefined) return Promise.resolve(false);
    if (step.stopped) this.rows.delete(id);
    else this.rows.set(id, { ...row, state: copy.state });
    this.steps.push({ ...copy, at: step.at, id });
    return Promise.resolve(true);
  }
}
