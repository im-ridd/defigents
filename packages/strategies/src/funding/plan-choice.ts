import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  subtractDecimals,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';
import { FUNDING_RULES, type FundingVenue } from './config.ts';
import type { FundingPair } from './pairs.ts';
import type { CampaignVenue } from './plan-config.ts';

/**
 * Which pairs a points plan opens, and how its money gets there (ADR 0047): the volume still missing at
 * the least cost. The legs that are for no campaign go on one venue at a time, because money on more of
 * them would sit idle, or cost to move.
 */

const ZERO = decimal('0');

/** A pair and what holding it until the next round would cost, as a fraction of a leg. */
export interface PricedPair extends FundingPair {
  /** The campaigns it makes volume for: two when they hold each other's legs. */
  readonly campaigns: readonly CampaignVenue[];
  readonly cost: number;
}

export interface Wanted<T> {
  /** Legs each campaign still misses. */
  readonly missing: ReadonlyMap<CampaignVenue, number>;
  /** The most a leg of a campaign can cost, as a fraction of a leg. */
  readonly allowed: number;
  /** The venues the other legs can go on. */
  readonly opposites: readonly FundingVenue[];
  /** What moving the margin for these pairs would cost, as a fraction of a leg. */
  readonly moving: (pairs: readonly T[]) => number;
}

/** What a pair costs for each campaign it makes volume for. */
export const costPerLeg = ({ cost, campaigns }: PricedPair): number => cost / campaigns.length;
export const cheapestFirst = (a: PricedPair, b: PricedPair): number => costPerLeg(a) - costPerLeg(b);

/** Whether two pairs would hold the same coin on the same venue. */
export const clashes = (a: FundingPair, b: FundingPair): boolean =>
  a.coin === b.coin && [a.short, a.long].some((venue) => venue === b.short || venue === b.long);

/** The legs each campaign would still miss with `pairs` open. */
export function stillMissing(
  missing: ReadonlyMap<CampaignVenue, number>,
  pairs: readonly PricedPair[],
): Map<CampaignVenue, number> {
  return new Map([...missing].map(([c, legs]) => [c, legs - pairs.filter((p) => p.campaigns.includes(c)).length]));
}

/** Whether every campaign of a pair still misses a leg. */
export const isWanted = ({ campaigns }: PricedPair, missing: ReadonlyMap<CampaignVenue, number>): boolean =>
  campaigns.every((c) => (missing.get(c) ?? 0) > 0);

const legsIn = (pairs: readonly PricedPair[]): number => pairs.reduce((sum, p) => sum + p.campaigns.length, 0);

/** Takes the pairs in their order, as long as their campaigns need them. */
function inTurn<T extends PricedPair>(pairs: readonly T[], missing: Wanted<T>['missing']): T[] {
  const taken: T[] = [];
  for (const pair of pairs) {
    if (isWanted(pair, stillMissing(missing, taken)) && !taken.some((t) => clashes(t, pair))) taken.push(pair);
  }
  return taken;
}

/**
 * Takes first the pairs whose campaigns miss the most legs: with three of them, two could fill each other up
 * and leave the third without anyone to pair with.
 */
function evenly<T extends PricedPair>(pairs: readonly T[], missing: Wanted<T>['missing']): T[] {
  const taken: T[] = [];
  for (;;) {
    const left = stillMissing(missing, taken);
    const missedBy = (pair: T): number => pair.campaigns.reduce((sum, c) => sum + (left.get(c) ?? 0), 0);
    const [first, ...others] = pairs.filter((p) => isWanted(p, left) && !taken.some((t) => clashes(t, p)));
    if (first === undefined) return taken;
    taken.push(others.reduce((best, p) => (missedBy(p) > missedBy(best) ? p : best), first));
  }
}

/** The pairs of `offers` that make the most of the missing volume, and among those ways the cheapest one. */
export function cheapestPairs<T extends PricedPair>(offers: readonly T[], wanted: Wanted<T>): readonly T[] {
  const { missing, allowed, opposites, moving } = wanted;
  const fit = offers.filter((o) => costPerLeg(o) <= allowed).sort(cheapestFirst);
  const shared = fit.filter((o) => o.campaigns.length > 1);
  const costOf = (pairs: readonly T[]): number => pairs.reduce((sum, p) => sum + p.cost, moving(pairs));
  /** Without the dearest pairs, until the rest also pays for the margin it has to move. */
  const affordable = (pairs: readonly T[]): readonly T[] => {
    let left = [...pairs].sort(cheapestFirst);
    while (left.length > 0 && costOf(left) > allowed * legsIn(left)) left = left.slice(0, -1);
    return left;
  };
  const waysWith = (opposite: FundingVenue | undefined): (readonly T[])[] => {
    const others = fit.filter((o) => o.campaigns.length === 1 && [o.short, o.long].some((v) => v === opposite));
    // A shared pair serves two campaigns, but its coin may be cheaper for each of them alone.
    const some = Array.from({ length: shared.length + 1 }, (_, count) => shared.slice(0, count));
    return [...some, evenly(shared, missing)].map((first) => affordable(inTurn([...first, ...others], missing)));
  };
  return [undefined, ...opposites].flatMap(waysWith).reduce<readonly T[]>((best, way) => {
    const more = legsIn(way) - legsIn(best);
    return more > 0 || (more === 0 && costOf(way) < costOf(best)) ? way : best;
  }, []);
}

/** Money put on a venue: from another one, or from what is on none yet. */
export interface MarginMove {
  readonly from: FundingVenue | null;
  readonly to: FundingVenue;
  readonly amount: DecimalString;
}

export interface MarginState {
  /** Margin the new legs take on each venue. */
  readonly needs: ReadonlyMap<FundingVenue, DecimalString>;
  /** What each venue can still take as margin. */
  readonly free: ReadonlyMap<FundingVenue, DecimalString>;
  /** Money on no venue. */
  readonly aside: DecimalString;
}

const isLess = (a: DecimalString, b: DecimalString): boolean => compareDecimals(a, b) < 0;
const least = (a: DecimalString, b: DecimalString): DecimalString => (isLess(a, b) ? a : b);
const isWorthMoving = (amount: DecimalString): boolean => !isLess(amount, FUNDING_RULES.worthMoving);

/** What each venue should have: the margin of its legs and their reserve, or an equal part of what there is. */
function goalsOf({ needs, free, aside }: MarginState): (venue: FundingVenue) => DecimalString {
  const margins = sumDecimals([ZERO, ...needs.values()]);
  const withReserve = divideDecimals(margins, FUNDING_RULES.invested, 6) ?? margins;
  const there = sumDecimals([aside, ...[...free.values()].filter((amount) => isLess(ZERO, amount))]);
  const shared = least(there, withReserve);
  return (venue) => divideDecimals(multiplyDecimals(needs.get(venue) ?? ZERO, shared), margins, 6) ?? ZERO;
}

/**
 * The moves that give every venue the margin of its new legs: first with the money on no venue, then with
 * what the others can spare. A venue that has its margin already is left alone.
 */
export function marginMoves(state: MarginState): MarginMove[] {
  const goalOn = goalsOf(state);
  const has = new Map(state.free);
  let { aside } = state;
  const amountOn = (venue: FundingVenue): DecimalString => has.get(venue) ?? ZERO;
  const spareOn = (venue: FundingVenue): DecimalString => subtractDecimals(amountOn(venue), goalOn(venue));
  const add = (venue: FundingVenue, amount: DecimalString): void => {
    has.set(venue, addDecimals(amountOn(venue), amount));
  };
  const moves: MarginMove[] = [];
  for (const [to, margin] of state.needs) {
    if (!isLess(amountOn(to), margin)) continue;
    const own = least(aside, subtractDecimals(ZERO, spareOn(to)));
    if (isWorthMoving(own)) {
      moves.push({ from: null, to, amount: own });
      aside = subtractDecimals(aside, own);
      add(to, own);
    }
    const donors = [...has.keys()].filter((v) => v !== to).sort((a, b) => compareDecimals(spareOn(b), spareOn(a)));
    for (const from of donors) {
      if (!isLess(amountOn(to), margin)) break;
      const amount = least(spareOn(from), subtractDecimals(FUNDING_RULES.transferCost, spareOn(to)));
      if (!isWorthMoving(amount)) break;
      moves.push({ from, to, amount });
      add(from, subtractDecimals(ZERO, amount));
      add(to, subtractDecimals(amount, FUNDING_RULES.transferCost));
    }
  }
  return moves;
}

/** What the moves cost, in USDC: only money that leaves a venue pays. */
export function costOfMoves(moves: readonly MarginMove[]): DecimalString {
  const paid = moves.filter((m) => m.from !== null).length;
  return multiplyDecimals(FUNDING_RULES.transferCost, decimal(String(paid)));
}
