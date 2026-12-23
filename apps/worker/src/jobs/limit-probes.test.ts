import { decimal, type PerpBook, type PerpQuoteProvider, type PerpTape } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import {
  newFundingTrial,
  parseFundingTrialConfig,
  type FundingVenue,
  type LimitOutcome,
  type PostedPair,
} from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { OpenFundingTrial } from './funding-trials.ts';
import { LimitProbeRunner, type LimitProbeStore, type WaitingProbe } from './limit-probes.ts';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 23, 17, 0, 10);
const VENUES: FundingVenue[] = ['hyperliquid', 'pacifica'];

const BOOK: PerpBook = {
  bids: [{ price: decimal('99.9'), size: decimal('1000') }],
  asks: [{ price: decimal('100.1'), size: decimal('1000') }],
};

/** A venue whose price jumps both ways in the minute after the next. */
class Venue implements PerpQuoteProvider {
  readonly id: string;
  readonly venue: FundingVenue;
  readonly booked: string[] = [];
  /** Since when its trades are known, after the start asked for. */
  missing = 0;
  down = false;

  constructor(venue: FundingVenue) {
    this.id = venue;
    this.venue = venue;
  }

  quotes(): Promise<never[]> {
    return Promise.resolve([]);
  }

  book(coin: string): Promise<PerpBook> {
    this.booked.push(coin);
    return Promise.resolve(BOOK);
  }

  tape(_coin: string, from: number): Promise<PerpTape> {
    if (this.down) return Promise.reject(new Error(`${this.venue} is down`));
    const jump = { start: from + MINUTE, low: decimal('99'), high: decimal('101'), close: decimal('100') };
    return Promise.resolve({ from: from + this.missing, minutes: [jump] });
  }
}

class MemoryStore implements LimitProbeStore {
  readonly posted = new Map<string, PostedPair>();
  readonly settled: (LimitOutcome | null)[] = [];

  waiting(): Promise<WaitingProbe[]> {
    return Promise.resolve([...this.posted].map(([id, posted]) => ({ id, posted })));
  }

  post(id: string, posted: PostedPair): Promise<boolean> {
    this.posted.set(id, posted);
    return Promise.resolve(true);
  }

  settle(id: string, outcome: LimitOutcome | null): Promise<boolean> {
    this.settled.push(outcome);
    return Promise.resolve(this.posted.delete(id));
  }
}

function trialWith(coins: readonly string[], stopping = false): OpenFundingTrial {
  const config = parseFundingTrialConfig({ objective: 'income', capital: '1000', venues: VENUES });
  const state = newFundingTrial(config, START);
  state.candidates = coins.map((coin) => ({
    coin,
    short: 'pacifica',
    long: 'hyperliquid',
    spread: 0.3,
    net: 0.2,
    pointsLegs: 1,
  }));
  return { id: 't', config, stopping, state };
}

function setup(trials: OpenFundingTrial[]) {
  const clock = new ManualClock(START);
  const store = new MemoryStore();
  const [hyperliquid, pacifica] = [new Venue('hyperliquid'), new Venue('pacifica')];
  let ids = 0;
  const runner = new LimitProbeRunner({
    venues: [hyperliquid, pacifica],
    trials: { open: () => Promise.resolve(trials) },
    store,
    clock,
    newId: () => {
      ids += 1;
      return String(ids);
    },
  });
  return { clock, store, hyperliquid, pacifica, runner };
}

describe('the simulated limit orders', () => {
  it('post a pair, wait, and read what became of it', async () => {
    const { clock, store, runner } = setup([trialWith(['SOL'])]);
    expect(await runner.step()).toBe(1);
    clock.advance(10 * MINUTE);
    await runner.step();
    // Too early to tell.
    expect(store.settled).toEqual([]);
    clock.advance(20 * MINUTE);
    await runner.step();
    expect(store.settled).toEqual([expect.objectContaining({ filled: 2, shortMinute: 2, longMinute: 2 })]);
  });

  it('take the pairs in turn, each once, and none of a trial that is closing', async () => {
    const coins = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const { pacifica, runner } = setup([trialWith(coins), trialWith(['A']), trialWith(['Z'], true)]);
    await runner.step();
    await runner.step();
    expect(pacifica.booked).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'A', 'B', 'C', 'D']);
  });

  it('do nothing without a trial', async () => {
    expect(await setup([]).runner.step()).toBe(0);
    expect(await setup([{ ...trialWith([]), state: null }]).runner.step()).toBe(0);
  });

  it('are dropped when the trades since then are gone', async () => {
    const { clock, store, pacifica, runner } = setup([trialWith(['SOL'])]);
    await runner.step();
    pacifica.missing = 5 * MINUTE;
    clock.advance(30 * MINUTE);
    await runner.step();
    expect(store.settled).toEqual([null]);
  });

  it('wait for a venue that does not answer, for a while', async () => {
    const trials = [trialWith(['SOL'])];
    const { clock, store, pacifica, runner } = setup(trials);
    await runner.step();
    trials.length = 0;
    pacifica.down = true;
    clock.advance(30 * MINUTE);
    await expect(runner.step()).rejects.toThrow('pacifica is down');
    expect(store.posted.size).toBe(1);
    clock.advance(120 * MINUTE);
    await expect(runner.step()).rejects.toThrow('pacifica is down');
    expect(store.settled).toEqual([null]);
  });
});
