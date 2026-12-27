import { decimal, type DecimalString } from '@defigents/core';
import { z } from 'zod';
import { InvalidCoinBasketError } from '../errors.ts';
import { chosenAmount } from '../funding/config.ts';

/**
 * Funding between coins (Agents 7, ADR 0048, research 10): every Monday long the coins with the lowest
 * funding and short the ones with the highest, for the same money on each side. It earns the funding paid
 * by who holds the fashionable coins with leverage, and what those coins then lose against the others.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The rules as they were simulated on 2020-2026, the same for every basket. */
export const BASKET_RULES = {
  /** Days of funding on Binance that rank the coins... */
  signalDays: 7,
  /** ...and days of candles their volume and their volatility are measured on. */
  lookbackDays: 30,
  /** Daily returns known in those days, at least. */
  minReturns: 24,
  /** Days since a coin was listed. */
  minAgeDays: 60,
  /** USD traded on the median day. */
  minVolume: 5_000_000,
  /** A price that moves less than this in a day is pegged to something: its weight would take the whole side. */
  minVolatility: 0.005,
  /** The coins ranked, the most traded first; with fewer than `least` nothing is touched. */
  universe: 32,
  least: 15,
  /** One coin in this many on each side. */
  part: 3,
  /** Share of the money on each side. */
  perSide: 0.4,
  /** A position is closed when its price goes this much against it since the last review. */
  stop: decimal('0.5'),
  /** The smallest order: Hyperliquid's own minimum, or this share of the money when it is more. */
  minOrder: { usdc: decimal('10'), share: decimal('0.01') },
  /** How long a review waits for what could not be read, before doing without it. */
  patience: 6 * HOUR,
  /** USD traded in 24 hours under which a coin is not looked at: none that qualifies was ever below. */
  worthReading: 250_000,
} as const;

/** What tells a basket from the trials and the plans in the tables they share. */
export const COIN_BASKET = 'coin-basket';

/** In USDC. With less, too many positions would be under the smallest order; with more, some over 500 USDC. */
export const BASKET_CAPITAL = { min: 500, max: 5000 } as const;

const coinBasketConfigSchema = z.object({ kind: z.literal(COIN_BASKET), capital: chosenAmount }).strict();
export type CoinBasketConfig = z.infer<typeof coinBasketConfigSchema>;

/** Why a capital cannot be simulated; null when it can. */
export function capitalRefusal(capital: DecimalString, { min, max }: { min: number; max: number }): string | null {
  const amount = Number(capital);
  return amount < min || amount > max ? `The capital goes from ${String(min)} to ${String(max)} USDC` : null;
}

/** Checks what the operator chose; throws with the reason in words. */
export function parseCoinBasketConfig(input: unknown): CoinBasketConfig {
  const parsed = coinBasketConfigSchema.safeParse(input);
  if (!parsed.success) throw new InvalidCoinBasketError('Write the capital as a number of USDC, like 1000');
  const refusal = capitalRefusal(parsed.data.capital, BASKET_CAPITAL);
  if (refusal !== null) throw new InvalidCoinBasketError(refusal);
  return parsed.data;
}

/** Gold and dollars, not coins. */
const NOT_COINS = new Set(['PAXG', 'XAUT', 'USDE', 'USTC']);

export const isBasketCoin = (coin: string): boolean => !NOT_COINS.has(coin);

/** 1970 began on a Thursday: the first Monday came four days later. */
const FIRST_MONDAY = 4 * DAY;
const WEEK = 7 * DAY;

/** The Monday, at midnight UTC, of the week a moment is in. */
export const mondayOf = (at: number): number => Math.floor((at - FIRST_MONDAY) / WEEK) * WEEK + FIRST_MONDAY;

/** The first Monday a basket is reviewed on: the one it is started on, or the next. */
export function firstReviewOf(startedAt: number): number {
  const monday = mondayOf(startedAt);
  return startedAt < monday + DAY ? monday : monday + WEEK;
}
