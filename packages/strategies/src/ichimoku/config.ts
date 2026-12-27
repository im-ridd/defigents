import { decimal } from '@defigents/core';
import { z } from 'zod';
import { capitalRefusal } from '../basket/config.ts';
import { InvalidIchimokuTrialError } from '../errors.ts';
import { chosenAmount } from '../funding/config.ts';

/**
 * Ichimoku on many coins (Agents 10, ADR 0059): every midnight the most traded coins are looked at, a
 * position is opened on the first day all five conditions hold, and closed when a day ends beyond the Kijun.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The rules as they were simulated, the same for every trial. */
export const ICHIMOKU_RULES = {
  /** Days of the three lines, and how far ahead the cloud is drawn: the classic numbers, no other was tried. */
  tenkan: 9,
  kijun: 26,
  slow: 52,
  shift: 26,
  /** Days of the average true range the sizes and the safety stops are counted in. */
  atr: 14,
  /** Days of candles a coin needs before it is judged, and those read. */
  leastDays: 80,
  readDays: 200,
  /** The coins looked at: the most traded on the median of the days before the one that is judged. */
  universe: 30,
  volumeDays: 30,
  /** Positions at once. */
  slots: 10,
  /** Share of the money lost at the safety stop, which is this many ranges away; and the most in one coin. */
  risk: 0.01,
  stopRanges: 3,
  most: 0.2,
  /** Hyperliquid's smallest order, in USDC. */
  minOrder: decimal('10'),
  /** How long a review waits for what could not be read, before doing without it. */
  patience: 2 * HOUR,
  /** After this long from midnight the prices are no longer those of the signal: nothing is opened. */
  lateAfter: 6 * HOUR,
} as const;

/** What tells it from the other trials in the tables they share. */
export const ICHIMOKU = 'ichimoku';

/** In USDC. With less, some positions would be under the smallest order; with more, some over 500 USDC. */
export const ICHIMOKU_CAPITAL = { min: 1000, max: 5000 } as const;

const ichimokuConfigSchema = z.object({ kind: z.literal(ICHIMOKU), capital: chosenAmount }).strict();
export type IchimokuConfig = z.infer<typeof ichimokuConfigSchema>;

/** Checks what the operator chose; throws with the reason in words. */
export function parseIchimokuConfig(input: unknown): IchimokuConfig {
  const parsed = ichimokuConfigSchema.safeParse(input);
  if (!parsed.success) throw new InvalidIchimokuTrialError('Write the capital as a number of USDC, like 1000');
  const refusal = capitalRefusal(parsed.data.capital, ICHIMOKU_CAPITAL);
  if (refusal !== null) throw new InvalidIchimokuTrialError(refusal);
  return parsed.data;
}

/** The midnight, in UTC, of the day a moment is in. */
export const midnightOf = (at: number): number => Math.floor(at / DAY) * DAY;

/** The candles a review needs: the first and the last day, both included. */
export const ichimokuCandleDays = (day: number): { readonly from: Date; readonly to: Date } => ({
  from: new Date(day - ICHIMOKU_RULES.readDays * DAY),
  to: new Date(day - DAY),
});

/** The first midnight a trial started at a moment can open something: the one just gone while its prices last. */
export const firstNightOf = (startedAt: number): number => {
  const night = midnightOf(startedAt);
  return startedAt < night + ICHIMOKU_RULES.lateAfter ? night : night + DAY;
};
