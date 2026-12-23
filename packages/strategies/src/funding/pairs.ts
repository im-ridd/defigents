import type { PerpQuote } from '@defigents/core';
import {
  FUNDING_RULES,
  FUNDING_THRESHOLDS,
  FUNDING_VENUE_TERMS,
  type FundingObjective,
  type FundingVenue,
} from './config.ts';

/**
 * Which pairs of venues are worth holding on a coin, judged only on the funding already paid. Rates
 * are plain numbers here, like the indicators (ADR 0040): they choose, they never become amounts.
 */

const HOURS_A_YEAR = 8760;

/** The mean funding of a coin on a venue over the lookback. */
export interface FundingAverage {
  readonly venue: FundingVenue;
  readonly coin: string;
  /** Per hour, as a fraction. */
  readonly rate: number;
  /** Hours it was read in. */
  readonly hours: number;
}

export interface FundingPair {
  readonly coin: string;
  readonly short: FundingVenue;
  readonly long: FundingVenue;
}

export interface FundingCandidate extends FundingPair {
  /** Yearly difference in funding, before costs. */
  readonly spread: number;
  /** The same after the fees of going in and out. */
  readonly net: number;
  /** Legs on a venue with points. */
  readonly pointsLegs: number;
}

export const quoteKey = (venue: string, coin: string): string => `${venue}/${coin}`;

/** The averages by venue and coin, without those known for too few hours. */
export function knownAverages(averages: readonly FundingAverage[]): Map<string, number> {
  return new Map(
    averages.filter((a) => a.hours >= FUNDING_RULES.minHours).map((a) => [quoteKey(a.venue, a.coin), a.rate]),
  );
}

/** Yearly difference in funding of a pair; undefined when a side is not known well enough. */
export function yearlySpread(pair: FundingPair, averages: ReadonlyMap<string, number>): number | undefined {
  const short = averages.get(quoteKey(pair.short, pair.coin));
  const long = averages.get(quoteKey(pair.long, pair.coin));
  return short === undefined || long === undefined ? undefined : (short - long) * HOURS_A_YEAR;
}

/** A cost paid once, as a yearly rate over the days a pair is expected to be held. */
export function yearlyCost(cost: number): number {
  return cost * (365 / FUNDING_RULES.holdDays);
}

/** The fees of both legs, in and out, as a fraction of the position. */
function roundTripFees({ short, long }: FundingPair): number {
  return 2 * (Number(FUNDING_VENUE_TERMS[short].takerFee) + Number(FUNDING_VENUE_TERMS[long].takerFee));
}

/** How far apart two prices are, as a fraction of the lower one. */
export function priceGap(a: string, b: string): number {
  const [x, y] = [Number(a), Number(b)];
  return Math.abs(x - y) / Math.min(x, y);
}

function tradable(short: PerpQuote | undefined, long: PerpQuote | undefined): boolean {
  if (short === undefined || long === undefined) return false;
  const thinnest = Math.min(Number(short.volume24h), Number(long.volume24h));
  return thinnest >= FUNDING_RULES.minVolume && priceGap(short.mark, long.mark) <= FUNDING_RULES.maxEntryGap;
}

const pointsLegsOf = ({ short, long }: FundingPair): number =>
  [short, long].filter((v) => FUNDING_VENUE_TERMS[v].points).length;

function byPreference(objective: FundingObjective): (a: FundingCandidate, b: FundingCandidate) => number {
  return (a, b) => (objective === 'points' ? b.pointsLegs - a.pointsLegs : 0) || b.net - a.net;
}

export interface PairSearch {
  readonly objective: FundingObjective;
  readonly venues: readonly FundingVenue[];
  readonly averages: ReadonlyMap<string, number>;
  readonly quotes: ReadonlyMap<string, PerpQuote>;
}

/** The pairs worth opening now, the preferred ones first; several per coin, as a venue may be full. */
export function fundingCandidates({ objective, venues, averages, quotes }: PairSearch): FundingCandidate[] {
  const coins = new Set([...quotes.values()].map((q) => q.coin));
  const { enter } = FUNDING_THRESHOLDS[objective];
  const found: FundingCandidate[] = [];
  const consider = (pair: FundingPair): void => {
    const spread = yearlySpread(pair, averages);
    if (spread === undefined || spread > FUNDING_RULES.maxSpread) return;
    const net = spread - yearlyCost(roundTripFees(pair));
    const pointsLegs = pointsLegsOf(pair);
    if (net < enter || (objective === 'points' && pointsLegs === 0)) return;
    if (!tradable(quotes.get(quoteKey(pair.short, pair.coin)), quotes.get(quoteKey(pair.long, pair.coin)))) return;
    found.push({ ...pair, spread, net, pointsLegs });
  };
  for (const coin of coins) {
    for (const short of venues) {
      for (const long of venues) if (short !== long) consider({ coin, short, long });
    }
  }
  return found.sort(byPreference(objective));
}
