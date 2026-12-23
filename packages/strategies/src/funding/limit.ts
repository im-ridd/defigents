import { decimal, divideDecimals, type DecimalString, type PerpMinute, type PerpTape } from '@defigents/core';
import { openingPrices, type PairBooks } from './book.ts';
import { FUNDING_RULES, FUNDING_VENUE_TERMS, takerFeeOf, type FundingVenue } from './config.ts';
import { yearlyCost, type FundingPair } from './pairs.ts';

/**
 * Would limit orders fill, and what would they save (Agents 5-2, ADR 0045)? Both legs of a pair wait
 * at the best price of their real books; the trades that follow tell which would have filled. Costs
 * are plain numbers, fractions of a leg's value: they measure, they never become amounts.
 */

const MINUTE = 60_000;

export const LIMIT_RULES = {
  /** How long both orders wait. */
  waitMinutes: 25,
  /** After one fills, how long the other may still wait before it is taken at the market. */
  hedgeMinutes: 5,
  /** USD of each leg. */
  notional: decimal('1000'),
} as const;

/** One leg as it was posted. */
export interface PostedLeg {
  readonly venue: FundingVenue;
  /** Where the order waits: the best bid to buy, the best ask to sell. */
  readonly price: DecimalString;
  /** What taking the whole size from the book costs instead, on average. */
  readonly market: DecimalString;
  readonly mid: number;
}

export interface PostedPair {
  readonly coin: string;
  readonly postedAt: number;
  readonly short: PostedLeg;
  readonly long: PostedLeg;
}

export interface LimitOutcome {
  /** Minutes until each order alone would have filled; null when it would not in the wait. */
  readonly shortMinute: number | null;
  readonly longMinute: number | null;
  /** How many legs were paid as limit orders. */
  readonly filled: 0 | 1 | 2;
  /** Going in at the market at once, fees included. */
  readonly marketCost: number;
  /** Going in with limit orders, the leg left behind taken at the market, fees included. */
  readonly limitCost: number;
}

/** The first minute watched: the one the orders are posted in is left out, as part of it came before. */
export const tapeStart = (postedAt: number): number => Math.ceil(postedAt / MINUTE) * MINUTE;

/** Both legs waiting at the best prices of their books; undefined when a book is empty or too thin. */
export function postPair(
  { coin, short, long }: FundingPair,
  books: PairBooks,
  postedAt: number,
): PostedPair | undefined {
  const [ask] = books.short.asks;
  const [bid] = books.long.bids;
  const [shortBid] = books.short.bids;
  const [longAsk] = books.long.asks;
  if (!ask || !bid || !shortBid || !longAsk) return undefined;
  const size = divideDecimals(LIMIT_RULES.notional, bid.price, 12);
  const market = size === undefined ? undefined : openingPrices(books, size);
  if (market === undefined) return undefined;
  const middle = (a: DecimalString, b: DecimalString): number => (Number(a) + Number(b)) / 2;
  return {
    coin,
    postedAt,
    short: { venue: short, price: ask.price, market: market.short, mid: middle(ask.price, shortBid.price) },
    long: { venue: long, price: bid.price, market: market.long, mid: middle(bid.price, longAsk.price) },
  };
}

type Side = 'short' | 'long';
const other = (side: Side): Side => (side === 'short' ? 'long' : 'short');

/**
 * Minutes until an order filled: only a trade beyond its price counts, because at its price others
 * were waiting before it.
 */
function fillMinute(posted: PostedPair, side: Side, minutes: readonly PerpMinute[]): number | null {
  const start = tapeStart(posted.postedAt);
  const price = Number(posted[side].price);
  const beyond = (m: PerpMinute): boolean => (side === 'short' ? Number(m.high) > price : Number(m.low) < price);
  const hit = minutes.find((m) => m.start >= start && m.start < start + LIMIT_RULES.waitMinutes * MINUTE && beyond(m));
  return hit === undefined ? null : (hit.start - start) / MINUTE + 1;
}

/** What a price costs against the middle of the book when the orders were posted. */
function costOf(leg: PostedLeg, side: Side, price: number): number {
  return side === 'short' ? 1 - price / leg.mid : price / leg.mid - 1;
}

const feeOf = (posted: PostedPair, side: Side): number => Number(takerFeeOf(posted[side].venue, posted.coin));

function takerCost(posted: PostedPair, side: Side): number {
  const leg = posted[side];
  return costOf(leg, side, Number(leg.market)) + feeOf(posted, side);
}

function makerCost(posted: PostedPair, side: Side): number {
  const leg = posted[side];
  return costOf(leg, side, Number(leg.price)) + Number(FUNDING_VENUE_TERMS[leg.venue].makerFee);
}

/** How far a venue's price moved from its middle by the end of a minute; undefined when it did not trade since `from`. */
function moveBy(leg: PostedLeg, tape: PerpTape, from: number, until: number): number | undefined {
  const last = tape.minutes.findLast((m) => m.start >= from && m.start < until);
  return last === undefined ? undefined : Number(last.close) / leg.mid - 1;
}

/** Taking the leg left behind once the wait is over: the price moved meanwhile, for better or worse. */
function lateCost(posted: PostedPair, side: Side, tapes: Readonly<Record<Side, PerpTape>>, filledAt: number): number {
  const start = tapeStart(posted.postedAt);
  const from = start + (filledAt - 1) * MINUTE;
  const until = start + (filledAt + LIMIT_RULES.hedgeMinutes) * MINUTE;
  // A venue that did not trade meanwhile followed the other one, which did: that is where the fill was.
  const move =
    moveBy(posted[side], tapes[side], from, until) ?? moveBy(posted[other(side)], tapes[other(side)], from, until) ?? 0;
  return takerCost(posted, side) + (side === 'short' ? -move : move);
}

/**
 * What would have happened to a posted pair, from the trades of both venues. Undefined when a venue
 * no longer gives the trades since the orders were posted.
 */
export function settlePair(posted: PostedPair, tapes: Readonly<Record<Side, PerpTape>>): LimitOutcome | undefined {
  const start = tapeStart(posted.postedAt);
  if (tapes.short.from > start || tapes.long.from > start) return undefined;
  const shortMinute = fillMinute(posted, 'short', tapes.short.minutes);
  const longMinute = fillMinute(posted, 'long', tapes.long.minutes);
  const marketCost = takerCost(posted, 'short') + takerCost(posted, 'long');
  const outcome = { shortMinute, longMinute, marketCost };
  const [first, second] = [shortMinute ?? Infinity, longMinute ?? Infinity].sort((a, b) => a - b) as [number, number];
  // Nothing held yet: the pair goes in at the market, as it would have without waiting.
  if (first === Infinity) return { ...outcome, filled: 0, limitCost: marketCost };
  if (second <= first + LIMIT_RULES.hedgeMinutes) {
    return { ...outcome, filled: 2, limitCost: makerCost(posted, 'short') + makerCost(posted, 'long') };
  }
  const side: Side = shortMinute === first ? 'short' : 'long';
  const limitCost = makerCost(posted, side) + lateCost(posted, other(side), tapes, first);
  return { ...outcome, filled: 1, limitCost };
}

/** A pair that was posted and settled. */
export interface LimitProbe {
  readonly posted: PostedPair;
  readonly outcome: LimitOutcome;
}

export interface LimitSummary {
  readonly probes: number;
  /** Probes with both legs, one or none paid as limit orders. */
  readonly both: number;
  readonly one: number;
  readonly none: number;
  /** Mean cost of going in, as a fraction of a leg. */
  readonly marketCost: number;
  readonly limitCost: number;
  /** What limit orders would add to a trial's yearly return on its capital, always invested. */
  readonly yearlyGain: number;
  readonly venues: readonly {
    readonly venue: FundingVenue;
    readonly orders: number;
    /** Orders that alone would have filled in the wait, and the minutes half of those took. */
    readonly filled: number;
    readonly medianMinutes: number | null;
  }[];
}

const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  const lower = sorted[Math.floor((sorted.length - 1) / 2)];
  return upper === undefined || lower === undefined ? null : (upper + lower) / 2;
}

/** The probes put together; null without any. */
export function limitSummary(probes: readonly LimitProbe[]): LimitSummary | null {
  if (probes.length === 0) return null;
  const withLegs = (filled: LimitOutcome['filled']): number => probes.filter((p) => p.outcome.filled === filled).length;
  const marketCost = mean(probes.map((p) => p.outcome.marketCost));
  const limitCost = mean(probes.map((p) => p.outcome.limitCost));
  const orders = new Map<FundingVenue, (number | null)[]>();
  for (const { posted, outcome } of probes) {
    for (const side of ['short', 'long'] as const) {
      const { venue } = posted[side];
      orders.set(venue, [...(orders.get(venue) ?? []), outcome[`${side}Minute`]]);
    }
  }
  return {
    probes: probes.length,
    both: withLegs(2),
    one: withLegs(1),
    none: withLegs(0),
    marketCost,
    limitCost,
    // Out costs as much as in; each leg is worth the invested part of the capital.
    yearlyGain: yearlyCost(2 * (marketCost - limitCost)) * Number(FUNDING_RULES.invested),
    venues: [...orders].map(([venue, minutes]) => {
      const filled = minutes.filter((m) => m !== null);
      return { venue, orders: minutes.length, filled: filled.length, medianMinutes: median(filled) };
    }),
  };
}
