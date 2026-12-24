import { decimal, type PerpBook, type PerpQuote } from '@defigents/core';
import type { PairBooks } from './book.ts';
import type { FundingVenue } from './config.ts';
import type { FundingEvent, Quotes } from './held.ts';
import { quoteKey, type FundingPair } from './pairs.ts';
import { pairKey } from './plan-search.ts';
import type { PointsPlan } from './plan.ts';

/** An invented market for the tests of the points plans, and the steps the worker takes on it. */

const A_YEAR = 8760;

export const bookAt = (bid: string, ask: string, size = '1000'): PerpBook => ({
  bids: [{ price: decimal(bid), size: decimal(size) }],
  asks: [{ price: decimal(ask), size: decimal(size) }],
});
export const both = (book: PerpBook): PairBooks => ({ short: book, long: book });
/** Going in and out of it costs nothing but the fees. */
export const FLAT = bookAt('100', '100');
/** ...and of this one, 0.2% of a leg. */
export const WIDE = bookAt('99.9', '100.1');

export interface InventedMarket {
  readonly averages: ReadonlyMap<string, number>;
  readonly quotes: Quotes;
  readonly booksOf: (pair: FundingPair) => PairBooks;
}

export interface MarketOptions {
  /** The order books that are not flat, by venue and coin. */
  readonly books?: Readonly<Record<string, PerpBook>>;
  /** What Arch quotes to go in and out of a coin; nothing at all without it. */
  readonly spread?: Readonly<Record<string, string>>;
  /** USD traded in a day, by coin. */
  readonly volume?: Readonly<Record<string, string>>;
}

export type Fundings = Partial<Record<FundingVenue, Readonly<Record<string, number>>>>;

/** Coins at 100 USD on every venue, which pays on each the yearly funding given. */
export function marketOf(yearly: Fundings, { books = {}, spread, volume = {} }: MarketOptions = {}): InventedMarket {
  const listed = Object.entries(yearly).flatMap(([venue, coins]) =>
    Object.entries(coins).map(([coin, rate]) => ({ venue: venue as FundingVenue, coin, rate })),
  );
  const quoteOf = (venue: FundingVenue, coin: string): PerpQuote => ({
    venue,
    coin,
    mark: decimal('100'),
    funding: decimal('0'),
    volume24h: decimal(volume[coin] ?? '5000000'),
    ...(venue === 'arch' && spread !== undefined && { spread: decimal(spread[coin] ?? '0') }),
  });
  const bookOf = (venue: string, coin: string): PerpBook => books[quoteKey(venue, coin)] ?? FLAT;
  return {
    averages: new Map(listed.map(({ venue, coin, rate }) => [quoteKey(venue, coin), rate / A_YEAR])),
    quotes: new Map(listed.map(({ venue, coin }) => [quoteKey(venue, coin), quoteOf(venue, coin)])),
    booksOf: ({ coin, short, long }) => ({ short: bookOf(short, coin), long: bookOf(long, coin) }),
  };
}

export const noFunding = (coins: readonly string[]): Record<string, number> =>
  Object.fromEntries(coins.map((coin) => [coin, 0]));

/** What the worker does at a step to change the pairs; the order books are the ones of now. */
export function stepOn(plan: PointsPlan, market: InventedMarket, now: number): FundingEvent[] {
  const { averages, quotes, booksOf } = market;
  const events = plan.turn(now);
  const answered = new Set<string>([...quotes.values()].map((q) => q.venue));
  const look = () => {
    const found = plan.search(averages, quotes, now);
    return plan.choose(found, new Map(found.pairs.map((pair) => [pairKey(pair), booksOf(pair)])), quotes, now);
  };
  const { chosen, events: missing } = plan.isLookDue(now, answered) ? look() : { chosen: [], events: [] };
  events.push(...closeAll(plan, plan.outdated(chosen), market), ...plan.openAll(chosen, now), ...missing);
  return events;
}

export const closeAll = (
  plan: PointsPlan,
  closings: ReturnType<PointsPlan['outdated']>,
  { booksOf }: InventedMarket,
): FundingEvent[] =>
  closings.map((closing) => {
    const { coin, short, long } = closing.position;
    return plan.close(closing, booksOf({ coin, short: short.venue, long: long.venue }));
  });

export const kindsOf = (events: readonly FundingEvent[]): string[] => events.map((e) => e.kind);
/** The pairs held, like "AAA pacifica/lighter": short on the first, long on the second. */
export const heldBy = (plan: PointsPlan): string[] =>
  plan.book.positions.map((p) => `${p.coin} ${p.short.venue}/${p.long.venue}`);
export const coinsHeldBy = (plan: PointsPlan): string[] => plan.book.positions.map((p) => p.coin);
