import type { PerpBook, PerpQuoteProvider } from '@defigents/core';
import type { Clock } from '@defigents/providers';
import {
  FUNDING_RULES,
  knownAverages,
  quoteKey,
  type FundingAverage,
  type FundingClosing,
  type FundingEvent,
  type FundingPair,
  type FundingVenue,
  type HeldPairs,
  type PairBooks,
  type Quotes,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * What the venues say at a step of the simulated funding bots, trials (ADR 0045) and points plans
 * (ADR 0047) alike: read once, the same for all of them.
 */

const HOUR = 3_600_000;

export interface Market {
  readonly now: number;
  /** The last hour that ended. */
  readonly lastHour: Date;
  readonly quotes: Quotes;
  readonly answered: ReadonlySet<string>;
  readonly averages: () => Promise<ReadonlyMap<string, number>>;
  readonly books: (pair: FundingPair) => Promise<PairBooks | undefined>;
}

export interface MarketSources {
  readonly venues: readonly PerpQuoteProvider[];
  /** The mean funding by venue and coin over the hours after `since`, up to `until`. */
  readonly averages: (venues: readonly FundingVenue[], since: Date, until: Date) => Promise<FundingAverage[]>;
  readonly clock: Clock;
}

/** The value of `read`, asked once. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => (value ??= read());
}

/** Asks every venue for its quotes; the ones that do not answer are left out and end up in `failures`. */
export async function readMarket({ venues, averages, clock }: MarketSources, failures: unknown[]): Promise<Market> {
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
      return knownAverages(await averages(known, since, lastHour));
    }),
    books: bookReader(venues),
  };
}

/** The books of a pair, each read once per step; undefined when a venue does not give its own. */
function bookReader(venues: readonly PerpQuoteProvider[]): Market['books'] {
  const read = new Map<string, Promise<PerpBook>>();
  const bookOf = (venue: string, coin: string): Promise<PerpBook> => {
    const key = quoteKey(venue, coin);
    const provider = venues.find((v) => v.venue === venue);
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

export async function closeAll(
  closings: readonly FundingClosing[],
  pairs: HeldPairs,
  market: Market,
): Promise<FundingEvent[]> {
  const events: FundingEvent[] = [];
  for (const closing of closings) {
    const { coin, short, long } = closing.position;
    events.push(pairs.close(closing, await market.books({ coin, short: short.venue, long: long.venue })));
  }
  return events;
}
