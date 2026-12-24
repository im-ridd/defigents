import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * The simulated funding bots on the operator page (Agents 5-1, ADR 0045): two opposite legs on two
 * venues, with no real money. Amounts are exact decimals in USDC, rates plain numbers a year (0.12 = 12%).
 */

const count = z.number().int().nonnegative();
const venue = z.string();

export const fundingObjective = z.enum(['income', 'points']);
export type FundingObjective = z.infer<typeof fundingObjective>;

export const fundingTrialStatus = z.enum(['running', 'stopping', 'stopped']);
export type FundingTrialStatus = z.infer<typeof fundingTrialStatus>;

export const fundingTrialSummary = z.object({
  id: uuid,
  objective: fundingObjective,
  capital: decimalString,
  venues: z.array(venue),
  status: fundingTrialStatus,
  createdAt: isoDate,
  steppedAt: isoDate.nullable(),
  stoppedAt: isoDate.nullable(),
  /** The money now with the open pairs at the venues' prices; the capital before the first step. */
  equity: decimalString,
  result: decimalString,
  /** What made the result, over the whole trial. */
  funding: decimalString,
  fees: decimalString,
  transferCosts: decimalString,
  /** USD traded on the venues with points. */
  pointsVolume: decimalString,
  open: count,
  closed: count,
});
export type FundingTrialSummary = z.infer<typeof fundingTrialSummary>;

const fundingLeg = z.object({ venue, entry: decimalString, mark: decimalString, funding: decimalString });

export const fundingPosition = z.object({
  id: count,
  coin: z.string(),
  size: decimalString,
  /** USD of each leg at the short's price. */
  value: decimalString,
  openedAt: isoDate,
  /** The yearly difference in funding it was opened for. */
  spread: z.number(),
  /** How far apart the two prices are, as a fraction. */
  gap: z.number(),
  short: fundingLeg,
  long: fundingLeg,
  price: decimalString,
  funding: decimalString,
  fees: decimalString,
  net: decimalString,
});
export type FundingPositionView = z.infer<typeof fundingPosition>;

export const fundingAccount = z.object({
  venue,
  points: z.boolean(),
  equity: decimalString,
  /** Equity over the value of its positions; null without positions. */
  margin: z.number().nullable(),
  /** What points are counted on: USD traded, and USD of positions times the hours they were held. */
  volume: decimalString,
  positionHours: decimalString,
  fees: decimalString,
  funding: decimalString,
});
export type FundingAccountView = z.infer<typeof fundingAccount>;

export const fundingCandidate = z.object({
  coin: z.string(),
  short: venue,
  long: venue,
  spread: z.number(),
  net: z.number(),
});
export type FundingCandidateView = z.infer<typeof fundingCandidate>;

export const fundingTrialEvent = z.object({
  id: uuid,
  at: isoDate,
  kind: z.enum(['started', 'stopped', 'opened', 'closed', 'reviewed', 'transfer', 'skipped', 'error']),
  message: z.string(),
});
export type FundingTrialEvent = z.infer<typeof fundingTrialEvent>;

export const fundingTrialResponse = fundingTrialSummary.extend({
  positions: z.array(fundingPosition),
  accounts: z.array(fundingAccount),
  /** The best pairs at the last review, before their order books. */
  candidates: z.array(fundingCandidate),
  /** The money hour by hour. */
  curve: z.array(z.object({ at: isoDate, equity: decimalString })),
  /** The newest first. */
  events: z.array(fundingTrialEvent),
});
export type FundingTrialResponse = z.infer<typeof fundingTrialResponse>;

export const operatorFundingTrialsResponse = z.object({
  /** False where the API has no queue to the worker (development without Valkey). */
  available: z.boolean(),
  venues: z.array(z.object({ id: venue, points: z.boolean() })),
  capital: z.object({ min: z.number(), max: z.number() }),
  /** The newest first. */
  trials: z.array(fundingTrialSummary),
});
export type OperatorFundingTrialsResponse = z.infer<typeof operatorFundingTrialsResponse>;

/**
 * Limit orders simulated on the trials' pairs (Agents 5-2): both legs wait at the best price of the real
 * books and the venues' trades tell which would have filled. Costs are fractions of a leg's value.
 */
export const operatorFundingOrdersResponse = z.object({
  /** The probes of the last days, and how each one was made. */
  days: count,
  notional: decimalString,
  waitMinutes: count,
  hedgeMinutes: count,
  /** Probes left out, because a venue no longer gave the trades since they were posted. */
  unknown: count,
  /** Null until a probe is over. */
  summary: z
    .object({
      probes: count,
      /** Probes with both legs, one or none paid as limit orders. */
      both: count,
      one: count,
      none: count,
      marketCost: z.number(),
      limitCost: z.number(),
      /** What limit orders would add to a trial's yearly return (0.02 = 2%). */
      yearlyGain: z.number(),
      venues: z.array(z.object({ venue, orders: count, filled: count, medianMinutes: z.number().nullable() })),
    })
    .nullable(),
});
export type OperatorFundingOrdersResponse = z.infer<typeof operatorFundingOrdersResponse>;

export const fundingTrialParams = z.object({ id: uuid });

export const startFundingTrialBody = z.object({
  objective: fundingObjective,
  capital: decimalString,
  venues: z.array(z.string().max(32)).max(10),
});
export type StartFundingTrialBody = z.infer<typeof startFundingTrialBody>;
