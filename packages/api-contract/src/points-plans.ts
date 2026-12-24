import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { fundingAccount, fundingPosition, fundingTrialEvent, fundingTrialStatus } from './funding-trials.ts';
import { decimalString } from './portfolio.ts';

/**
 * The simulated points plans on the operator page (Agents 6, ADR 0047): volume for the points campaigns of
 * one or more venues, made every few days with pairs held on two of them, with no real money. Amounts are
 * exact decimals in USDC, rates plain numbers a year (0.12 = 12%).
 */

const count = z.number().int().nonnegative();
const venue = z.string();

export const pointsPlanSummary = z.object({
  id: uuid,
  /** The venues whose campaigns the volume is for, and what was made on each. */
  campaigns: z.array(z.object({ venue, done: decimalString })),
  /** The venues that can hold the other legs, besides the ones of the campaigns. */
  opposites: z.array(venue),
  /** USD to trade on each campaign's venue at every round. */
  volume: decimalString,
  everyDays: count,
  /** The last day, in UTC. */
  until: z.iso.date(),
  maxCost: decimalString,
  status: fundingTrialStatus,
  /** Why it ended by itself: it cost as much as allowed, or its last day passed. */
  ending: z.enum(['budget', 'ended']).nullable(),
  createdAt: isoDate,
  steppedAt: isoDate.nullable(),
  stoppedAt: isoDate.nullable(),
  capital: decimalString,
  /** The money now with the open pairs at the venues' prices; the capital before the first step. */
  equity: decimalString,
  result: decimalString,
  /** Rounds in all and the one going on, from 1; the next one's start, null when there is none. */
  rounds: count,
  round: count,
  nextRoundAt: isoDate.nullable(),
  /** The rounds that passed, by how many of their pairs were opened. */
  past: z.object({ full: count, partial: count, skipped: count }),
  /** Volume asked on each campaign's venue by the rounds so far, and by the whole plan. */
  due: decimalString,
  total: decimalString,
  /** What it cost so far, closing everything now included; negative while it is ahead. */
  spent: decimalString,
  /** Pairs held now. */
  open: count,
});
export type PointsPlanSummary = z.infer<typeof pointsPlanSummary>;

export const pointsPlanLook = z.object({
  at: isoDate,
  /** The most a pair could cost until the next round for each campaign it makes volume for. */
  allowed: decimalString,
  /** What it compared, the cheapest first: the pairs it chose, and the best ones of the other coins. */
  pairs: z.array(
    z.object({
      coin: z.string(),
      short: venue,
      long: venue,
      spread: z.number(),
      /** Null where an order book was too thin. */
      cost: decimalString.nullable(),
      /** Whether it costs no more than allowed, and whether it was picked. */
      fits: z.boolean(),
      chosen: z.boolean(),
    }),
  ),
});
export type PointsPlanLook = z.infer<typeof pointsPlanLook>;

export const pointsPlanResponse = pointsPlanSummary.extend({
  /** USD of each leg of a pair, and its leverage. */
  leg: decimalString,
  leverage: z.number(),
  /** The part of the capital that no pair needed yet: it is on no venue. */
  aside: decimalString,
  /** What makes the cost so far: `closing` is what closing the open pairs now would take. */
  cost: z.object({
    fees: decimalString,
    transfers: decimalString,
    closing: decimalString,
    /** These two count for the plan when positive. */
    funding: decimalString,
    prices: decimalString,
  }),
  positions: z.array(fundingPosition),
  accounts: z.array(fundingAccount),
  /** The last time it looked for pairs. */
  look: pointsPlanLook.nullable(),
  /** The money hour by hour. */
  curve: z.array(z.object({ at: isoDate, equity: decimalString })),
  /** The newest first. */
  events: z.array(fundingTrialEvent),
});
export type PointsPlanResponse = z.infer<typeof pointsPlanResponse>;

const bounds = z.object({ min: z.number(), max: z.number() });
/** A venue to choose, and what taking from its book costs, as a fraction. */
const choice = z.object({ id: venue, takerFee: decimalString });

export const operatorPointsPlansResponse = z.object({
  /** False where the API has no queue to the worker (development without Valkey). */
  available: z.boolean(),
  campaigns: z.array(choice),
  opposites: z.array(choice),
  volume: bounds,
  everyDays: bounds,
  /** The part of a round a pair is held for at least: a last round shorter than this is not made. */
  shortestHold: z.number(),
  /** Leverage of each leg, and the USDC a plan takes for each USD of a round's volume on a campaign's venue. */
  leverage: z.number(),
  money: z.number(),
  /** The newest first. */
  plans: z.array(pointsPlanSummary),
});
export type OperatorPointsPlansResponse = z.infer<typeof operatorPointsPlansResponse>;

export const pointsPlanParams = z.object({ id: uuid });

const chosen = z.array(z.string().max(32)).max(16);
/** As written in the form: the plan's own rules say in words what is wrong with it. */
export const startPointsPlanBody = z.object({
  campaigns: chosen,
  opposites: chosen,
  volume: z.string().max(32),
  everyDays: z.number(),
  until: z.string().max(32),
  maxCost: z.string().max(32),
});
export type StartPointsPlanBody = z.infer<typeof startPointsPlanBody>;
