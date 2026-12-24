import { divideDecimals, roundToSignificant, type DecimalString } from '@defigents/core';
import { closingPrices, crossingCost, openingPrices, type PairBooks, type PairPrices } from './book.ts';
import { FUNDING_RULES, FUNDING_VENUE_TERMS, type FundingVenue } from './config.ts';
import type { Quotes } from './held.ts';
import { quoteKey, roundTripFees, tradable, yearlySpread, type FundingPair } from './pairs.ts';
import { cheapestFirst, clashes, isWanted, type PricedPair } from './plan-choice.ts';
import { PLAN_RULES, type CampaignVenue } from './plan-config.ts';

/**
 * The pairs a points plan can open, and what each would cost until the next round (ADR 0047): first as far
 * as the quotes tell, on every couple of venues, then at the prices of the order books of the best coins.
 */

const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;

/** A pair as far as the quotes tell, before its order books. */
export interface PlanPair extends PricedPair {
  /** Yearly difference in funding; never negative, as the short goes where longs pay the most. */
  readonly spread: number;
}

/** The same at the prices of its order books. */
export interface PlanOffer extends PlanPair {
  readonly size: DecimalString;
  readonly fill: PairPrices;
  /** What closing it at once would give. */
  readonly back: PairPrices;
}

/** Why a campaign has nothing to choose from. */
export type Lack = 'unread' | 'unknown' | 'none' | 'thin';

export interface PlanSearch {
  /** The pairs whose order books to read, coin by coin. */
  readonly pairs: readonly PlanPair[];
  /** The campaigns without any. */
  readonly lacks: ReadonlyMap<CampaignVenue, Lack>;
}

export interface PlanSearchRequest {
  /** The campaigns that miss a leg: they can hold each other's. */
  readonly campaigns: readonly CampaignVenue[];
  readonly opposites: readonly FundingVenue[];
  readonly averages: ReadonlyMap<string, number>;
  readonly quotes: Quotes;
  /** How long a pair would be held, in years. */
  readonly held: number;
  readonly isFree: (pair: FundingPair) => boolean;
}

export const pairKey = ({ coin, short, long }: FundingPair): string => `${short}/${long}/${coin}`;

export function searchPairs(request: PlanSearchRequest): PlanSearch {
  const lacks = new Map<CampaignVenue, Lack>();
  const found = new Map<string, PlanPair>();
  const coins = new Set<string>();
  for (const campaign of request.campaigns) {
    const { pairs, lack } = pairsOf(campaign, request);
    if (lack !== null) lacks.set(campaign, lack);
    for (const pair of pairs) found.set(pairKey(pair), pair);
    for (const coin of coinsToRead(pairs, request.quotes)) coins.add(coin);
  }
  const pairs = [...found.values()].filter((p) => coins.has(p.coin)).sort((a, b) => a.coin.localeCompare(b.coin));
  return { pairs, lacks };
}

interface CampaignPairs {
  readonly pairs: readonly PlanPair[];
  /** Why there is none. */
  readonly lack: Lack | null;
}
const lacking = (lack: Lack): CampaignPairs => ({ pairs: [], lack });

/** Every pair a campaign could open, on each venue its other leg can go on. */
function pairsOf(campaign: CampaignVenue, request: PlanSearchRequest): CampaignPairs {
  const { campaigns, opposites, averages, quotes, held, isFree } = request;
  const partners = campaigns.filter((c) => c !== campaign);
  const quoted = [...quotes.values()]
    .filter((q) => q.venue === campaign)
    .flatMap(({ coin }) => [...partners, ...opposites].map((other) => ({ coin, other })))
    .filter(({ coin, other }) => quotes.has(quoteKey(other, coin)));
  if (quoted.length === 0) return lacking('unread');
  const known = quoted.flatMap(({ coin, other }) => {
    const spread = yearlySpread({ coin, short: campaign, long: other }, averages);
    if (spread === undefined) return [];
    const sides = spread < 0 ? { short: other, long: campaign } : { short: campaign, long: other };
    const served = [campaign, ...partners.filter((c) => c === other)];
    return [{ coin, ...sides, spread: Math.abs(spread), campaigns: served }];
  });
  if (known.length === 0) return lacking('unknown');
  const open = known.filter((p) => isFree(p) && p.spread <= FUNDING_RULES.maxSpread && tradable(p, quotes));
  if (open.length === 0) return lacking('none');
  const costOf = (pair: (typeof open)[number]): number =>
    roundTripFees(pair) + quotedCrossing(pair, quotes) - pair.spread * held;
  return { pairs: open.map((pair) => ({ ...pair, cost: costOf(pair) })), lack: null };
}

/** The cheapest coins as far as the quotes tell, and the most traded ones, whose order books are the tightest. */
function coinsToRead(pairs: readonly PlanPair[], quotes: Quotes): readonly string[] {
  const { cheapest, mostTraded } = PLAN_RULES.tries;
  const coinsOf = (sorted: readonly PlanPair[]): string[] => [...new Set(sorted.map((p) => p.coin))];
  const cheap = coinsOf([...pairs].sort(cheapestFirst)).slice(0, cheapest);
  const traded = coinsOf([...pairs].sort((a, b) => tradedOn(b, quotes) - tradedOn(a, quotes)));
  return [...cheap, ...traded.filter((coin) => !cheap.includes(coin)).slice(0, mostTraded)];
}

/** Whether others' orders fill a venue's book: where one maker does, its quote says what crossing it takes. */
const hasOrders = (venue: FundingVenue): boolean => FUNDING_VENUE_TERMS[venue].singleMaker !== true;

/** USD a day on the quieter venue of a pair, of the ones where it says how full the order book is. */
function tradedOn({ coin, short, long }: FundingPair, quotes: Quotes): number {
  const volumes = [short, long].filter(hasOrders).map((v) => Number(quotes.get(quoteKey(v, coin))?.volume24h ?? 0));
  return Math.min(...volumes);
}

/** Going in and out at the prices the venues quote, where they do: the order books say the rest. */
function quotedCrossing({ coin, short, long }: FundingPair, quotes: Quotes): number {
  return [short, long]
    .filter((venue) => !hasOrders(venue))
    .reduce((sum, venue) => sum + Number(quotes.get(quoteKey(venue, coin))?.spread ?? 0), 0);
}

export interface PlanOfferTerms {
  /** USD of each leg. */
  readonly leg: DecimalString;
  readonly quotes: Quotes;
  /** How long the pair would be held, in years. */
  readonly held: number;
}

/** A pair at the prices of its order books; undefined when they are too thin for it. */
function offerOf(pair: PlanPair, books: PairBooks, { leg, quotes, held }: PlanOfferTerms): PlanOffer | undefined {
  const [campaign = pair.short] = pair.campaigns;
  const mark = quotes.get(quoteKey(campaign, pair.coin))?.mark;
  const coins = mark === undefined ? undefined : divideDecimals(leg, mark, 12);
  if (coins === undefined) return undefined;
  const size = roundToSignificant(coins, SIZE_DIGITS, SIZE_DECIMALS, 'down');
  const fill = openingPrices(books, size);
  const back = closingPrices(books, size);
  if (fill === undefined || back === undefined) return undefined;
  return { ...pair, cost: roundTripFees(pair) + crossingCost(fill, back) - pair.spread * held, size, fill, back };
}

/** A pair whose order books were read; without an offer when they are too thin for it. */
export interface ReadPair {
  readonly pair: PlanPair;
  readonly offer: PlanOffer | undefined;
}

/** The pairs whose order books were read, at their prices. */
export function priceAll(
  pairs: readonly PlanPair[],
  books: ReadonlyMap<string, PairBooks>,
  terms: PlanOfferTerms,
): ReadPair[] {
  return pairs.flatMap((pair) => {
    const read = books.get(pairKey(pair));
    return read === undefined ? [] : [{ pair, offer: offerOf(pair, read, terms) }];
  });
}

export interface PlanChoiceMade {
  readonly lacks: PlanSearch['lacks'];
  readonly read: readonly ReadPair[];
  readonly chosen: readonly PlanOffer[];
  /** The legs each campaign still misses with them. */
  readonly missing: ReadonlyMap<CampaignVenue, number>;
}

/** What a campaign that still misses a leg is left with: its cheapest offer, or why it has none. */
export type LeftOver = { readonly offer: PlanOffer } | { readonly lack: Lack };

export function leftFor(campaign: CampaignVenue, { lacks, read, chosen, missing }: PlanChoiceMade): LeftOver {
  const own = read.filter(({ pair }) => pair.campaigns.includes(campaign));
  if (own.length === 0) return { lack: lacks.get(campaign) ?? 'unread' };
  const others = own.filter(({ pair }) => isWanted(pair, missing) && !chosen.some((c) => clashes(c, pair)));
  const [offer] = others.flatMap((o) => o.offer ?? []).sort(cheapestFirst);
  return offer === undefined ? { lack: others.length > 0 ? 'thin' : 'none' } : { offer };
}

/** A pair as a look leaves it. */
export interface LookedPair extends FundingPair {
  readonly spread: number;
  /** Null where an order book was too thin. */
  readonly cost: number | null;
  /** Whether it was picked to be opened; the looks of 2026-12-24 do not say. */
  readonly chosen?: boolean;
}

/**
 * What a look compared, in `count` pairs at most: the ones chosen and, for each campaign, the cheapest of every
 * other coin. The cheapest come first, the ones too thin last.
 */
export function comparedIn(read: readonly ReadPair[], chosen: readonly PlanOffer[], count: number): LookedPair[] {
  const offers = read.flatMap(({ offer }) => offer ?? []).sort(cheapestFirst);
  const thin = read.flatMap(({ pair, offer }) => (offer === undefined ? [pair] : []));
  const seen = new Set<string>();
  const isNew = ({ coin, campaigns }: PlanPair): boolean => {
    const others = campaigns.map((c) => quoteKey(c, coin)).filter((key) => !seen.has(key));
    for (const key of others) seen.add(key);
    return others.length > 0;
  };
  const best = [...chosen, ...offers].filter(isNew).slice(0, count).sort(cheapestFirst);
  const rest = thin.filter(isNew).slice(0, count - best.length);
  const shown = ({ coin, short, long, spread }: PlanPair) => ({ coin, short, long, spread });
  return [
    ...best.map((offer) => ({ ...shown(offer), cost: offer.cost, chosen: chosen.includes(offer) })),
    ...rest.map((pair) => ({ ...shown(pair), cost: null, chosen: false })),
  ];
}
