import type { AirdropVenue, VenueAccount, VenueActivityProvider, VenueFill } from '@defigents/core';

/** Pages of fills read per wallet in a run: about two minutes at Pacifica's pace. */
export const PAGES_PER_WALLET = 20;

/** A workspace wallet whose trading on a venue counts for one of its cards. */
export interface VenueTarget {
  readonly tenantId: string;
  readonly walletId: string;
  readonly address: string;
  readonly venue: AirdropVenue;
}

/** How far back a wallet's fills were read. */
export interface VenueProgress {
  /** The newest fill stored. */
  readonly newestAt: Date | null;
  /** Older fills are still to read, at or before this time; null once all were read. */
  readonly resumeAt: Date | null;
  readonly complete: boolean;
}

export interface VenueStore {
  /** Of every workspace, the wallets to read: those of the cards it tracks with a venue. */
  targets(): Promise<VenueTarget[]>;
  progress(target: VenueTarget): Promise<VenueProgress | null>;
  /** Stores fills, those already stored are kept as they are. */
  saveFills(target: VenueTarget, fills: readonly VenueFill[]): Promise<void>;
  /** The account at this reading (null: the venue has none at the address) and how far its fills were read. */
  saveAccount(target: VenueTarget, account: VenueAccount | null, progress: VenueProgress | null): Promise<void>;
}

export interface VenueDependencies {
  readonly venues: readonly VenueActivityProvider[];
  readonly store: VenueStore;
}

interface Descent {
  /** The oldest fill was reached. */
  readonly ended: boolean;
  /** A fill at or before the time to stop at was reached. */
  readonly stopped: boolean;
  /** The newest fill read. */
  readonly newest: Date | null;
  /** The oldest fill read, where a later descent goes on from. */
  readonly lowest: Date | null;
  readonly pages: number;
}

interface Reading {
  readonly venue: VenueActivityProvider;
  readonly store: VenueStore;
  readonly target: VenueTarget;
}

/** Where the next page ends: at the oldest fill read, or a millisecond before when a page did not move back. */
function nextThrough(lowest: Date, through: Date | undefined): Date {
  return through === undefined || lowest < through ? lowest : new Date(lowest.getTime() - 1);
}

/**
 * Reads fills newest first from `from` (the newest without) until the oldest one, a fill at or
 * before `stopAt`, or `budget` pages, storing each page.
 */
async function descend(
  reading: Reading,
  from: Date | undefined,
  stopAt: Date | null,
  budget: number,
): Promise<Descent> {
  let through = from;
  let newest: Date | null = null;
  let lowest: Date | null = null;
  for (let pages = 1; pages <= budget; pages += 1) {
    const page = await reading.venue.fills(reading.target.address, through);
    await reading.store.saveFills(reading.target, page.fills);
    newest ??= page.fills[0]?.at ?? null;
    lowest = page.fills.at(-1)?.at ?? lowest;
    if (!page.more || page.fills.length === 0) return { ended: true, stopped: false, newest, lowest, pages };
    if (stopAt !== null && lowest !== null && lowest <= stopAt) {
      return { ended: false, stopped: true, newest, lowest, pages };
    }
    through = lowest === null ? through : nextThrough(lowest, through);
  }
  return { ended: false, stopped: false, newest, lowest, pages: budget };
}

const latest = (a: Date | null, b: Date | null): Date | null => (a === null || (b !== null && b > a) ? b : a);

/** Where reading the new fills left the wallet. */
function headProgress(before: VenueProgress | null, head: Descent): VenueProgress {
  const newestAt = latest(before?.newestAt ?? null, head.newest);
  if (head.ended) return { newestAt, resumeAt: null, complete: true };
  if (head.stopped && before !== null) return { ...before, newestAt };
  // The pages ran out before the fills already stored: the rest is read later from there.
  return { newestAt, resumeAt: head.lowest, complete: false };
}

/**
 * One wallet on one venue: its account, then its new fills down to those already stored, then older
 * ones still to read. When the new ones are more than the pages allow, the older ones are read again
 * from where the reading stopped: nothing is skipped, what was stored is kept.
 */
export async function readVenueWallet(reading: Reading, budget = PAGES_PER_WALLET): Promise<void> {
  const { venue, store, target } = reading;
  const account = await venue.account(target.address);
  const before = await store.progress(target);
  if (account === null) {
    await store.saveAccount(target, null, before);
    return;
  }
  const head = await descend(reading, undefined, before?.newestAt ?? null, budget);
  let progress = headProgress(before, head);
  const left = budget - head.pages;
  if (!progress.complete && progress.resumeAt !== null && left > 0) {
    const tail = await descend(reading, progress.resumeAt, null, left);
    progress = tail.ended
      ? { ...progress, resumeAt: null, complete: true }
      : { ...progress, resumeAt: tail.lowest ?? progress.resumeAt };
  }
  await store.saveAccount(target, account, progress);
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/**
 * Reads the trading of every wallet whose venue counts for a tracked card (Fase 2 A5), one at a
 * time. A wallet that could not be read keeps what it had; the first failure then fails the job.
 * Returns the wallets read.
 */
export async function refreshVenues(deps: VenueDependencies): Promise<number> {
  const venues = new Map(deps.venues.map((v) => [v.venue, v]));
  let read = 0;
  let failure: Error | undefined;
  for (const target of await deps.store.targets()) {
    const venue = venues.get(target.venue);
    if (venue === undefined) continue;
    try {
      await readVenueWallet({ venue, store: deps.store, target });
      read += 1;
    } catch (error) {
      failure ??= asError(error);
    }
  }
  if (failure !== undefined) throw failure;
  return read;
}
