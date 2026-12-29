import type { MarketRegime } from '@defigents/core';
import { z } from 'zod';
import { priceSourceSchema, type PriceSource } from '../indicators/bar.ts';
import { SWINGS_STATES, type SwingsState } from '../market/btc-swings.ts';

/**
 * The conditions of a strategy (ADR 0040, "blocchi del motore"): comparisons, crossings, thresholds,
 * durations ("for N bars"), the market regime, Bitcoin's swings, combined in an `and` / `or` / `not`
 * tree. They read values at the close of the bar the strategy decides on.
 */

/** Which candles a value comes from: the strategy's timeframe, or the higher one used as a filter. */
export const SERIES = ['main', 'filter'] as const;
export type Series = (typeof SERIES)[number];

/** Names of indicators in a definition: `emaFast`, `atr`, `trend1d`. */
export const indicatorNameSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,31}$/, 'Indicator names are camelCase, up to 32 characters');

/** A value a condition reads. */
export type Operand =
  /** An output of an indicator of the definition; `output` may be left out when it has only one. */
  | { readonly indicator: string; readonly output?: string | undefined }
  /** A value of the last closed candle (of the main series unless said). */
  | { readonly bar: PriceSource; readonly series?: Series | undefined }
  /** A fixed number: thresholds are comparisons with one. */
  | { readonly value: number };

export const operandSchema: z.ZodType<Operand> = z.union([
  z.strictObject({ indicator: indicatorNameSchema, output: z.string().min(1).optional() }),
  z.strictObject({ bar: priceSourceSchema, series: z.enum(SERIES).optional() }),
  z.strictObject({ value: z.number() }),
]);

/** Whose regime a condition reads: the bot's market, or Bitcoin's (the market's leader). */
export type RegimeOf = 'market' | 'btc';

/** What the daily candles say at the close of a bar, `null` while unknown. */
export interface MarketReadings {
  /** The regime (ADR 0034). */
  readonly regimes: Readonly<Record<RegimeOf, MarketRegime | null>>;
  /** Whether Bitcoin is calm or agitated (ADR 0062). */
  readonly btcSwings: SwingsState | null;
}

/** Longest "for N bars" a condition may ask: bounds the warm-up. */
export const MAX_FOR_BARS = 500;

export type Condition =
  /** `left > right` (`above`) or `left < right` (`below`). */
  | { readonly op: 'above' | 'below'; readonly left: Operand; readonly right: Operand }
  /** `left` was at or below `right` at the bar before and is above it now (or the mirror). */
  | { readonly op: 'crosses-above' | 'crosses-below'; readonly left: Operand; readonly right: Operand }
  /** The condition held at each of the last `bars` bars, this one included. */
  | { readonly op: 'for'; readonly bars: number; readonly condition: Condition }
  | { readonly op: 'and' | 'or'; readonly conditions: readonly Condition[] }
  | { readonly op: 'not'; readonly condition: Condition }
  /** The regime (ADR 0034) is one of these; false while it is unknown. */
  | { readonly op: 'regime'; readonly of?: RegimeOf | undefined; readonly is: readonly MarketRegime[] }
  /** Bitcoin's swings (ADR 0062) are these, whatever market the bot trades; false while unknown. */
  | { readonly op: 'btc-swings'; readonly is: SwingsState };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.strictObject({ op: z.enum(['above', 'below']), left: operandSchema, right: operandSchema }),
    z.strictObject({ op: z.enum(['crosses-above', 'crosses-below']), left: operandSchema, right: operandSchema }),
    z.strictObject({
      op: z.literal('for'),
      bars: z.number().int().min(2).max(MAX_FOR_BARS),
      condition: conditionSchema,
    }),
    z.strictObject({ op: z.enum(['and', 'or']), conditions: z.array(conditionSchema).min(1).max(16) }),
    z.strictObject({ op: z.literal('not'), condition: conditionSchema }),
    z.strictObject({
      op: z.literal('regime'),
      of: z.enum(['market', 'btc']).optional(),
      is: z.array(z.enum(['bull', 'range', 'bear'])).min(1),
    }),
    z.strictObject({ op: z.literal('btc-swings'), is: z.enum(SWINGS_STATES) }),
  ]),
);
