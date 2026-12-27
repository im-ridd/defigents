import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { heldCoinsPage, heldCoinsSummary, heldPosition, heldSide } from './held-coins.ts';

/**
 * The simulated Ichimoku on many coins on the operator page (Agents 10, ADR 0059): every night the most
 * traded coins, opened on the first day all five conditions hold, with no real money.
 */

export const ichimokuSummary = heldCoinsSummary.extend({
  /** The midnight (UTC) of the next look, past while it is made; null once it was stopped. */
  nextReviewAt: isoDate.nullable(),
  /** New signals left because all the places were taken. */
  crowdedOut: z.number().int().nonnegative(),
});
export type IchimokuSummary = z.infer<typeof ichimokuSummary>;

/** For a long, the mirror for a short; the ones a coin misses. */
export const ichimokuCondition = z.enum(['cloud', 'cross', 'chikou', 'ahead', 'kijun']);
export type IchimokuConditionView = z.infer<typeof ichimokuCondition>;

export const ichimokuCoin = z.object({
  coin: z.string(),
  /** The side that meets more conditions. */
  side: heldSide,
  missing: z.array(ichimokuCondition),
  /** Days in a row it has met them all: 1 is a new signal, 0 when one is missing. */
  since: z.number().int().nonnegative(),
  close: z.number(),
  kijun: z.number(),
  /** Whether the trial holds it now, on either side. */
  held: z.boolean(),
});
export type IchimokuCoinView = z.infer<typeof ichimokuCoin>;

export const ichimokuPosition = heldPosition.extend({
  /** The line at the last look: a day that ends beyond it closes the position; null when it was not read. */
  kijun: z.number().nullable(),
});
export type IchimokuPositionView = z.infer<typeof ichimokuPosition>;

export const ichimokuResponse = ichimokuSummary.extend({
  ...heldCoinsPage.shape,
  positions: z.array(ichimokuPosition),
  /** The most traded coins at the last look, the ones that meet more conditions first, and its midnight. */
  coins: z.array(ichimokuCoin),
  lookedOn: isoDate.nullable(),
});
export type IchimokuResponse = z.infer<typeof ichimokuResponse>;

export const operatorIchimokuResponse = z.object({
  /** False where the API has no queue to the worker (development without Valkey). */
  available: z.boolean(),
  capital: z.object({ min: z.number(), max: z.number() }),
  /** The first night that can open something for one started now: already past in its first hours. */
  firstReviewAt: isoDate,
  /** The newest first. */
  trials: z.array(ichimokuSummary),
});
export type OperatorIchimokuResponse = z.infer<typeof operatorIchimokuResponse>;

export const ichimokuParams = z.object({ id: uuid });

/** As written in the form: the trial's own rules say in words what is wrong with it. */
export const startIchimokuBody = z.object({ capital: z.string().max(32) });
export type StartIchimokuBody = z.infer<typeof startIchimokuBody>;
