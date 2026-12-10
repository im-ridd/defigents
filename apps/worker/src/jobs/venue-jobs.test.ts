import {
  decimal,
  type VenueAccount,
  type VenueActivityProvider,
  type VenueFill,
  type VenueFillPage,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { readVenueWallet, refreshVenues, type VenueProgress, type VenueStore, type VenueTarget } from './venue-jobs.ts';

const fill = (ms: number): VenueFill => ({
  id: String(ms),
  at: new Date(ms),
  notionalUsd: decimal('100'),
  feeUsd: decimal('0.04'),
  pnlUsd: decimal('-0.04'),
});

/** A venue with fills at the given times, `size` per page, newest first like the real ones. */
class FakeVenue implements VenueActivityProvider {
  readonly id = 'fake';
  readonly venue = 'pacifica';
  calls = 0;
  readonly #fills: VenueFill[];
  readonly #size: number;
  readonly #account: VenueAccount | null;

  constructor(
    times: readonly number[],
    size: number,
    account: VenueAccount | null = { equityUsd: decimal('50'), pnlUsd: decimal('5') },
  ) {
    this.#fills = times.map(fill).toSorted((a, b) => b.at.getTime() - a.at.getTime());
    this.#size = size;
    this.#account = account;
  }

  add(...times: number[]): void {
    this.#fills.push(...times.map(fill));
    this.#fills.sort((a, b) => b.at.getTime() - a.at.getTime());
  }

  fills(_account: string, through?: Date): Promise<VenueFillPage> {
    this.calls += 1;
    const older = this.#fills.filter((f) => through === undefined || f.at <= through);
    return Promise.resolve({ fills: older.slice(0, this.#size), more: older.length > this.#size });
  }

  account(): Promise<VenueAccount | null> {
    this.calls += 1;
    return Promise.resolve(this.#account);
  }
}

class MemoryStore implements VenueStore {
  readonly fills = new Map<string, VenueFill>();
  progressOf: VenueProgress | null = null;
  account: VenueAccount | null | undefined;
  readonly #targets: VenueTarget[];

  constructor(targets: VenueTarget[] = [TARGET]) {
    this.#targets = targets;
  }

  targets(): Promise<VenueTarget[]> {
    return Promise.resolve(this.#targets);
  }

  progress(): Promise<VenueProgress | null> {
    return Promise.resolve(this.progressOf);
  }

  saveFills(_target: VenueTarget, fills: readonly VenueFill[]): Promise<void> {
    for (const f of fills) if (!this.fills.has(f.id)) this.fills.set(f.id, f);
    return Promise.resolve();
  }

  saveAccount(_target: VenueTarget, account: VenueAccount | null, progress: VenueProgress | null): Promise<void> {
    this.account = account;
    this.progressOf = progress;
    return Promise.resolve();
  }
}

const TARGET: VenueTarget = { tenantId: 't', walletId: 'w', address: 'a', venue: 'pacifica' };
const times = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('readVenueWallet', () => {
  it('reads every fill of a small account and marks it complete', async () => {
    const venue = new FakeVenue(times(1, 25), 10);
    const store = new MemoryStore();
    await readVenueWallet({ venue, store, target: TARGET });
    expect(store.fills.size).toBe(25);
    expect(store.progressOf).toEqual({ newestAt: new Date(25), resumeAt: null, complete: true });
    expect(store.account?.equityUsd).toBe('50');
  });

  it('goes on from where the pages ran out, in later runs', async () => {
    const venue = new FakeVenue(times(1, 50), 10);
    const store = new MemoryStore();
    await readVenueWallet({ venue, store, target: TARGET }, 2);
    // A page ends at the oldest fill of the one before, included: fills of the same millisecond stay.
    expect(store.fills.size).toBe(19);
    expect(store.progressOf).toEqual({ newestAt: new Date(50), resumeAt: new Date(32), complete: false });
    await readVenueWallet({ venue, store, target: TARGET }, 2);
    // The newest page reaches what is stored at once; the second page goes on further back.
    expect(store.progressOf?.complete).toBe(false);
    await readVenueWallet({ venue, store, target: TARGET }, 10);
    expect(store.fills.size).toBe(50);
    expect(store.progressOf).toEqual({ newestAt: new Date(50), resumeAt: null, complete: true });
  });

  it('reads only the new fills of a complete account', async () => {
    const venue = new FakeVenue(times(1, 30), 10);
    const store = new MemoryStore();
    await readVenueWallet({ venue, store, target: TARGET });
    venue.add(31, 32, 33);
    venue.calls = 0;
    await readVenueWallet({ venue, store, target: TARGET });
    expect(venue.calls).toBe(2);
    expect(store.fills.size).toBe(33);
    expect(store.progressOf).toEqual({ newestAt: new Date(33), resumeAt: null, complete: true });
  });

  it('reads the gap again when the new fills are more than the pages', async () => {
    const venue = new FakeVenue(times(1, 10), 10);
    const store = new MemoryStore();
    await readVenueWallet({ venue, store, target: TARGET });
    venue.add(...times(11, 60));
    await readVenueWallet({ venue, store, target: TARGET }, 2);
    expect(store.progressOf).toEqual({ newestAt: new Date(60), resumeAt: new Date(42), complete: false });
    await readVenueWallet({ venue, store, target: TARGET }, 20);
    expect(store.fills.size).toBe(60);
    expect(store.progressOf?.complete).toBe(true);
  });

  it('moves past a millisecond with more fills than a page', async () => {
    const venue = new FakeVenue([1, 2, 5, 5, 5, 5, 6], 3);
    const store = new MemoryStore();
    await readVenueWallet({ venue, store, target: TARGET });
    expect(store.progressOf?.complete).toBe(true);
    // The fake ids are the times: the fills at 5 are one, the others are all read.
    expect([...store.fills.keys()].toSorted((a, b) => a.localeCompare(b))).toEqual(['1', '2', '5', '6']);
  });

  it('reads no fills of an address the venue has no account for', async () => {
    const venue = new FakeVenue(times(1, 5), 10, null);
    const store = new MemoryStore();
    await readVenueWallet({ venue, store, target: TARGET });
    expect(venue.calls).toBe(1);
    expect(store.account).toBeNull();
    expect(store.fills.size).toBe(0);
  });
});

describe('refreshVenues', () => {
  it('reads the other wallets when one fails, then fails', async () => {
    const failing: VenueActivityProvider = {
      id: 'broken',
      venue: 'pacifica',
      fills: () => Promise.reject(new Error('down')),
      account: () => Promise.resolve({ equityUsd: decimal('1'), pnlUsd: decimal('0') }),
    };
    const store = new MemoryStore([TARGET, { ...TARGET, walletId: 'w2' }]);
    await expect(refreshVenues({ venues: [failing], store })).rejects.toThrow('down');
  });

  it('counts the wallets read', async () => {
    const store = new MemoryStore([TARGET, { ...TARGET, walletId: 'w2' }]);
    expect(await refreshVenues({ venues: [new FakeVenue(times(1, 3), 10)], store })).toBe(2);
  });
});
