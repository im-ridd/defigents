import {
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  subtractDecimals,
  type DecimalString,
} from '@defigents/core';
import { z } from 'zod';
import { InvalidPointsPlanError } from '../errors.ts';
import { chosenAmount, FUNDING_RULES, type FundingVenue } from './config.ts';

/**
 * A points plan (Agents 6, ADR 0047): volume for a venue's points campaign, made every few days with
 * pairs held on two venues, for as little as it takes and up to a maximum cost.
 */

const DAY = 86_400_000;
const ZERO = decimal('0');

/** The campaigns with points going on, orders through an API and no rule against a bot (2026-12-24). */
export const CAMPAIGN_VENUES = ['pacifica', 'arch'] as const;
export type CampaignVenue = (typeof CAMPAIGN_VENUES)[number];
/** Where the other leg can go, the recommended one first. */
export const OPPOSITE_VENUES = ['hyperliquid', 'extended', 'lighter'] as const;

export const PLAN_RULES = {
  /** Pairs opened at every round. */
  slots: 3,
  /** Pairs whose order books are read when the plan looks for them, at most. */
  tries: 8,
  /** USD traded on the campaign's venue at every round: with less, a leg is too small to trade. */
  volume: { min: 300, max: 100_000 },
  /** Days between two rounds. */
  everyDays: { min: 1, max: 30 },
  /** The part of a round a pair is held for at least: closed at once, it would be volume for its own sake. */
  shortestHold: 0.25,
  /** A plan ends within so many days. */
  maxDays: 365,
} as const;

/** What tells a plan from a trial in the tables they share. */
export const POINTS_PLAN = 'points-plan';

export const pointsPlanConfigSchema = z
  .object({
    kind: z.literal(POINTS_PLAN),
    campaign: z.enum(CAMPAIGN_VENUES),
    opposite: z.enum(OPPOSITE_VENUES),
    /** USD to trade on the campaign's venue at every round: half closing its pairs, half opening others. */
    volume: chosenAmount,
    everyDays: z.number().int(),
    /** The last day, in UTC. */
    until: z.iso.date(),
    /** USDC. */
    maxCost: chosenAmount,
  })
  .strict();
export type PointsPlanConfig = z.infer<typeof pointsPlanConfigSchema>;

/** The two venues of a saved plan; none when its configuration cannot be read. */
export function planVenues(config: unknown): FundingVenue[] {
  const { data } = pointsPlanConfigSchema.safeParse(config);
  return data === undefined ? [] : [data.campaign, data.opposite];
}

/** USD of each leg of a pair. */
export function planLeg({ volume }: PointsPlanConfig): DecimalString {
  return divideDecimals(volume, decimal(String(2 * PLAN_RULES.slots)), 6) ?? ZERO;
}

/** The simulated USDC of a plan, both venues together: enough for its pairs at the trials' leverage, and their reserve. */
export function planCapital({ volume }: PointsPlanConfig): DecimalString {
  const worked = multiplyDecimals(decimal(String(FUNDING_RULES.leverage)), FUNDING_RULES.invested);
  return divideDecimals(volume, worked, 2) ?? ZERO;
}

/** The most a plan can be allowed to cost: its reserve, so that what is lost never makes its pairs smaller. */
export function planReserve(config: PointsPlanConfig): DecimalString {
  const keptAside = subtractDecimals(decimal('1'), FUNDING_RULES.invested);
  return multiplyDecimals(planCapital(config), keptAside);
}

/** When a plan ends: its last day is included. */
export const planEnd = ({ until }: PointsPlanConfig): number => Date.parse(until) + DAY;

/** How long a pair of a plan is held at least, in milliseconds. */
export const planHold = ({ everyDays }: PointsPlanConfig): number => PLAN_RULES.shortestHold * everyDays * DAY;

/**
 * The rounds of a plan that started at `start`. The last one may be shorter than the others, or a little
 * longer when one more would be too short to hold its pairs.
 */
export function planRounds(config: PointsPlanConfig, start: number): number {
  return Math.max(1, Math.ceil((planEnd(config) - planHold(config) - start) / (config.everyDays * DAY)));
}

interface Bounds {
  readonly min: number;
  readonly max: number;
}
const isWithin = (value: number, { min, max }: Bounds): boolean => value >= min && value <= max;
const fromTo = ({ min, max }: Bounds): string => `${String(min)} to ${String(max)}`;

/** What to write in a field that cannot be read. */
const ASKED: Readonly<Record<string, string>> = {
  campaign: 'Choose a campaign',
  opposite: 'Choose the venue of the other leg',
  volume: 'Write the volume as a number of USD, like 2000',
  everyDays: 'Write the days between two rounds as a whole number',
  until: 'Choose the last day',
  maxCost: 'Write the maximum cost as a number of USDC, like 15',
};

/** Checks what the operator chose; throws with the reason in words. */
export function parsePointsPlanConfig(input: unknown): PointsPlanConfig {
  const parsed = pointsPlanConfigSchema.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0]);
    throw new InvalidPointsPlanError(ASKED[field] ?? 'This is not a points plan');
  }
  const config = parsed.data;
  if (!isWithin(Number(config.volume), PLAN_RULES.volume)) {
    throw new InvalidPointsPlanError(`The volume goes from ${fromTo(PLAN_RULES.volume)} USD a round`);
  }
  if (!isWithin(config.everyDays, PLAN_RULES.everyDays)) {
    throw new InvalidPointsPlanError(`A round comes every ${fromTo(PLAN_RULES.everyDays)} days`);
  }
  const reserve = planReserve(config);
  if (compareDecimals(config.maxCost, ZERO) === 0 || compareDecimals(config.maxCost, reserve) > 0) {
    throw new InvalidPointsPlanError(`With this volume the maximum cost goes up to ${reserve} USDC, and is not zero`);
  }
  return config;
}

/** A plan started now has to leave the time to hold its pairs, and to end within a year. */
export function checkPlanPeriod(config: PointsPlanConfig, now: number): void {
  const end = planEnd(config);
  if (end <= now) throw new InvalidPointsPlanError('The last day has already passed');
  if (end - planHold(config) < now) throw new InvalidPointsPlanError('The last day is too near for rounds this long');
  if (end > now + (PLAN_RULES.maxDays + 1) * DAY) throw new InvalidPointsPlanError('A plan ends within a year');
}
