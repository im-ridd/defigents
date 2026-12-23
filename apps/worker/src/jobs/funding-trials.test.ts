import { decimal, type PerpBook, type PerpQuote, type PerpQuoteProvider } from '@defigents/core';
import type { FundingTrialStep } from '@defigents/db';
import { ManualClock } from '@defigents/providers/testing';
import type { FundingAverage, FundingTrialState, FundingVenue } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import {
  FundingTrialRunner,
  type FundingTrialStore,
  type OpenFundingTrial,
  type PaidFunding,
} from './funding-trials.ts';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 23, 16, 5);
const CONFIG = { objective: 'income', capital: '1000', venues: ['hyperliquid', 'pacifica'] };

const bookAt = (price: string): PerpBook => {
  const side = [{ price: decimal(price), size: decimal('1000') }];
  return { bids: side, asks: side };
};

class Venue implements PerpQuoteProvider {
  readonly id: string;
  readonly venue: FundingVenue;
  mark = '100';
  coins = ['SOL'];
  down = false;
  booksRead = 0;

  constructor(venue: FundingVenue) {
    this.id = venue;
    this.venue = venue;
  }

  async quotes(): Promise<PerpQuote[]> {
    await Promise.resolve();
    if (this.down) throw new Error(`${this.venue} is down`);
    return this.coins.map((coin) => ({
      venue: this.venue,
      coin,
      mark: decimal(this.mark),
      funding: decimal('0'),
      volume24h: decimal('9000000'),
    }));
  }

  async book(): Promise<PerpBook> {
    await Promise.resolve();
    this.booksRead += 1;
    if (this.down) throw new Error(`${this.venue} is down`);
    return bookAt(this.mark);
  }

  tape(): Promise<never> {
    return Promise.reject(new Error('a trial reads no trades'));
  }
}

class MemoryStore implements FundingTrialStore {
  readonly trials = new Map<string, OpenFundingTrial>();
  readonly steps: (FundingTrialStep & { readonly id: string })[] = [];
  /** Yearly funding on Pacifica; Hyperliquid's is zero. */
  yearly = 0.5;
  paidRates: PaidFunding[] = [];

  add(id: string, config: unknown = CONFIG): void {
    this.trials.set(id, { id, config, stopping: false, state: null });
  }

  stop(id: string): void {
    const trial = this.trials.get(id);
    if (trial) this.trials.set(id, { ...trial, stopping: true });
  }

  open(): Promise<OpenFundingTrial[]> {
    return Promise.resolve([...this.trials.values()]);
  }

  averages(): Promise<FundingAverage[]> {
    return Promise.resolve([
      { venue: 'hyperliquid', coin: 'SOL', rate: 0, hours: 168 },
      { venue: 'pacifica', coin: 'SOL', rate: this.yearly / 8760, hours: 168 },
    ]);
  }

  paid(_venues: readonly FundingVenue[], coins: readonly string[], since: Date, until: Date): Promise<PaidFunding[]> {
    const wanted = (r: PaidFunding): boolean =>
      coins.includes(r.coin) && r.hour > since.getTime() && r.hour <= until.getTime();
    return Promise.resolve(this.paidRates.filter(wanted));
  }

  save(id: string, step: FundingTrialStep): Promise<boolean> {
    // As the database does: what comes back is a copy.
    const state = JSON.parse(JSON.stringify(step.state)) as FundingTrialState;
    const trial = this.trials.get(id);
    if (trial === undefined) return Promise.resolve(false);
    if (step.stopped) this.trials.delete(id);
    else this.trials.set(id, { ...trial, state });
    this.steps.push({ ...step, id });
    return Promise.resolve(true);
  }
}

function setup() {
  const clock = new ManualClock(START);
  const store = new MemoryStore();
  const hyperliquid = new Venue('hyperliquid');
  const pacifica = new Venue('pacifica');
  const runner = new FundingTrialRunner({ venues: [hyperliquid, pacifica], store, clock });
  const kinds = (): string[][] => store.steps.map((s) => s.events.map((e) => e.kind));
  return { clock, store, hyperliquid, pacifica, runner, kinds };
}

describe('the steps of the funding trials', () => {
  it('reads nothing when no trial is open', async () => {
    const { runner, hyperliquid } = setup();
    hyperliquid.down = true;
    expect(await runner.step()).toBe(0);
  });

  it('opens at the first step, is paid by the hour and closes when asked', async () => {
    const { clock, store, runner, kinds } = setup();
    store.add('a');
    expect(await runner.step()).toBe(1);
    // 16:00 is the hour going on: it is paid at 17:00.
    store.paidRates = [
      { venue: 'pacifica', coin: 'SOL', hour: Date.UTC(2026, 11, 23, 16), rate: decimal('0.001') },
      { venue: 'hyperliquid', coin: 'SOL', hour: Date.UTC(2026, 11, 23, 16), rate: decimal('0.0001') },
    ];
    clock.advance(HOUR);
    await runner.step();
    const [first, second] = store.steps;
    // Short 160 USD at 0.1%, long at 0.01%.
    expect(Number(second?.equity) - Number(first?.equity)).toBeCloseTo(0.144);
    store.stop('a');
    await runner.step();
    expect(kinds()).toEqual([['opened'], [], ['closed', 'stopped']]);
    expect(store.steps[2]?.stopped).toBe(true);
    expect(store.trials.size).toBe(0);
  });

  it('reviews the pairs once a day and leaves the ones that faded', async () => {
    const { clock, store, runner, kinds } = setup();
    store.add('a');
    await runner.step();
    store.yearly = 0;
    clock.advance(HOUR);
    await runner.step();
    clock.advance(8 * HOUR);
    await runner.step();
    expect(kinds()).toEqual([['opened'], [], ['closed']]);
  });

  it('keeps a pair while a venue does not answer, and says that it failed', async () => {
    const { clock, store, pacifica, runner, kinds } = setup();
    store.add('a');
    await runner.step();
    pacifica.down = true;
    clock.advance(HOUR);
    await expect(runner.step()).rejects.toThrow('pacifica is down');
    // The step is saved all the same.
    expect(kinds()).toEqual([['opened'], []]);
    // Just after midnight the review waits for the venue; from 6:00 it goes on without.
    clock.advance(8 * HOUR);
    await expect(runner.step()).rejects.toThrow();
    const reviewed = () => store.trials.get('a')?.state?.reviewedDay;
    const before = reviewed();
    clock.advance(6 * HOUR);
    await expect(runner.step()).rejects.toThrow();
    expect(reviewed()).toBe(Number(before) + 1);
    // It cannot close without a book: it stays open and asks to stop again later.
    store.stop('a');
    await expect(runner.step()).rejects.toThrow();
    expect(kinds().at(-1)).toEqual(['error']);
    pacifica.down = false;
    await runner.step();
    expect(kinds().at(-1)).toEqual(['closed', 'stopped']);
  });

  it('settles a market that a venue closed', async () => {
    const { clock, store, pacifica, runner, kinds } = setup();
    store.add('a');
    await runner.step();
    pacifica.coins = [];
    clock.advance(HOUR);
    await runner.step();
    expect(kinds()).toEqual([['opened'], ['closed']]);
  });

  it('steps each trial on its own and reads a book once for all', async () => {
    const { store, pacifica, runner, kinds } = setup();
    store.add('broken', { objective: 'income' });
    store.add('a');
    store.add('b', { ...CONFIG, objective: 'points' });
    await expect(runner.step()).rejects.toThrow('Choose an objective');
    expect(kinds()).toEqual([['opened'], ['opened']]);
    expect(pacifica.booksRead).toBe(1);
  });

  it('never runs two steps together', async () => {
    const { store, runner, kinds } = setup();
    store.add('a');
    await Promise.all([runner.step(), runner.step()]);
    expect(kinds()).toEqual([['opened'], []]);
  });
});
