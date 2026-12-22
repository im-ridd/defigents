import { compareDecimals, decimal } from '@defigents/core';
import { z } from 'zod';
import { conditionSchema, indicatorNameSchema, SERIES } from '../conditions/condition.ts';
import { isHigherTimeframe, timeframeMs, timeframeSchema } from './timeframe.ts';

/**
 * A strategy as the operator writes it (ADR 0040, ADR 0044): not code, but a definition made of
 * blocks (indicators, conditions, sizing, exits, protections) and the few parameters a user may
 * choose. Validated with Zod and versioned: a bot runs one fixed version. Percentages are whole basis
 * points (100 = 1%), like the rest of the trading domain.
 */

const MAX_DAYS_MS = 30 * 86_400_000;

/** A positive amount in the quote currency (USDC), as an exact decimal. */
const amountSchema = z
  .string()
  .regex(/^\d+(\.\d+)?$/, 'Write amounts as plain decimals, e.g. "100" or "12.5"')
  .transform((value) => decimal(value))
  .refine((value) => compareDecimals(value, decimal('0')) > 0, 'Amounts must be above zero');

const bpsSchema = z.number().int().min(1).max(10_000);

/** A multiple of an indicator's value (in price units: an ATR), e.g. 2.5 × ATR. */
const indicatorDistanceSchema = z.strictObject({
  indicator: indicatorNameSchema,
  output: z.string().min(1).optional(),
  multiple: z.number().positive().max(100),
});

/** How far from the entry: a share of its price, or a multiple of an indicator (ATR). */
const distanceSchema = z.union([z.strictObject({ bps: bpsSchema }), indicatorDistanceSchema]);

/** A gain from the entry: a distance, or a multiple of the initial stop's distance (`r`). */
const targetSchema = z.union([distanceSchema, z.strictObject({ r: z.number().positive().max(100) })]);

const indicatorSpecSchema = z.strictObject({
  type: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
  /** Computed on the strategy's candles (`main`) or on the higher timeframe's (`filter`). */
  series: z.enum(SERIES).default('main'),
});

const sizingSchema = z.discriminatedUnion('kind', [
  /** The same value at every entry. */
  z.strictObject({ kind: z.literal('fixed'), notional: amountSchema }),
  /** A share of the budget (above 100% uses leverage). */
  z.strictObject({ kind: z.literal('budget'), bps: z.number().int().min(1).max(500_000) }),
  /** Fixed risk: the share of the budget lost if the initial stop is hit. */
  z.strictObject({ kind: z.literal('risk'), bps: z.number().int().min(1).max(2_000) }),
  /** Scaled on volatility: the share of the budget lost over a move of `multiple` × the indicator. */
  z.strictObject({
    kind: z.literal('volatility'),
    bps: z.number().int().min(1).max(2_000),
    indicator: indicatorNameSchema,
    output: z.string().min(1).optional(),
    multiple: z.number().positive().max(100),
  }),
]);

const takeProfitSchema = z.strictObject({ at: targetSchema, percent: z.number().int().min(1).max(100) });

const exitsSchema = z.strictObject({
  /** Always there: every position of a bot has a native stop on the venue (ADR 0042). */
  stop: distanceSchema,
  /** Take profits in up to 4 steps; their shares add up to 100. */
  takeProfits: z
    .array(takeProfitSchema)
    .min(1)
    .max(4)
    .refine((steps) => steps.reduce((sum, s) => sum + s.percent, 0) === 100, 'Take profit shares must add up to 100')
    .optional(),
  /** A stop that follows the best price; one in indicator multiples is set again at each candle. */
  trailing: z
    .strictObject({
      // The managed trailing stop keeps between 0.1% and 50% from the best price (Agents 3-7a).
      distance: z.union([z.strictObject({ bps: z.number().int().min(10).max(5_000) }), indicatorDistanceSchema]),
      activateAfter: targetSchema.optional(),
    })
    .optional(),
  /** The stop moves to the entry once the position gains this much. */
  breakeven: z.strictObject({ after: targetSchema }).optional(),
  /** The position closes after this many candles at most. */
  timeExit: z.strictObject({ bars: z.number().int().min(1).max(10_000) }).optional(),
});

const protectionsSchema = z.strictObject({
  /** No new position once the loss of the day (UTC) reaches this share of the budget... */
  maxDailyLossBps: bpsSchema,
  /** ...or the loss since the start reaches this one. */
  maxTotalLossBps: bpsSchema,
  /** After this many losing positions in a row, no new position for `pauseBars` candles. */
  losingStreak: z
    .strictObject({ losses: z.number().int().min(1).max(20), pauseBars: z.number().int().min(1).max(1_000) })
    .optional(),
  maxOrdersPerMinute: z.number().int().min(1).max(60).default(6),
});

const executionSchema = z.strictObject({
  /** How far from the close an entry or a close may fill (sent as an IOC limit there). */
  slippageBps: z.number().int().min(1).max(1_000).default(100),
  /** How far past its trigger a take profit or stop may fill. */
  triggerSlippageBps: z.number().int().min(1).max(2_000).default(500),
});

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const SIDE_CHOICES = ['long', 'short', 'both'] as const;
export type SideChoice = (typeof SIDE_CHOICES)[number];

const riskLevelSchema = z.strictObject({
  /** Multiplies the size the sizing gives. */
  sizeFactor: z.number().positive().max(4),
  /** Leverage of the bot's positions at this level (isolated margin). */
  leverage: z.number().int().min(1).max(50),
});

/** What the user chooses when starting a bot; the rest is fixed and tested. */
const paramsSchema = z.strictObject({
  /** The venue's names of the markets a bot may trade (`BTC`, `ETH`). */
  markets: z.array(z.string().regex(/^[A-Za-z0-9:]{1,32}$/)).min(1),
  budget: z
    .strictObject({ min: amountSchema, max: amountSchema })
    .refine((b) => compareDecimals(b.min, b.max) <= 0, 'The smallest budget must not exceed the largest'),
  risk: z.strictObject({
    default: z.enum(RISK_LEVELS),
    levels: z.strictObject({ low: riskLevelSchema, medium: riskLevelSchema, high: riskLevelSchema }),
  }),
  sides: z.strictObject({ default: z.enum(SIDE_CHOICES) }).optional(),
});

const sidesSchema = z.strictObject({ long: conditionSchema.optional(), short: conditionSchema.optional() });

export const strategyDefinitionSchema = z
  .strictObject({
    /** Stable name of the strategy across its versions. */
    id: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
    version: z.number().int().min(1),
    name: z.string().min(1).max(60),
    /** What it does, in words, for the catalog. */
    summary: z.string().min(1).max(500),
    /** The market phases it is meant for (ADR 0044). */
    phases: z.array(z.enum(['bear', 'range', 'bull'])).min(1),
    /** Its results do not justify real money yet: bots run it only in paper. */
    paperOnly: z.boolean().default(false),
    venue: z.literal('hyperliquid'),
    timeframe: timeframeSchema,
    /** The higher timeframe of the `filter` series. */
    filterTimeframe: timeframeSchema.optional(),
    indicators: z.record(indicatorNameSchema, indicatorSpecSchema),
    /** When to open a long or a short; a side without a condition is never opened. */
    entry: sidesSchema.refine((s) => s.long !== undefined || s.short !== undefined, 'Give at least one entry'),
    /** When to close a position of that side before its exits do. */
    exit: sidesSchema.default({}),
    sizing: sizingSchema,
    /** Highest leverage of the strategy; each risk level stays at or below it. */
    leverage: z.number().int().min(1).max(50),
    exits: exitsSchema,
    protections: protectionsSchema,
    execution: executionSchema.default({ slippageBps: 100, triggerSlippageBps: 500 }),
    params: paramsSchema,
  })
  .superRefine((def, ctx) => {
    const { filterTimeframe, timeframe } = def;
    if (filterTimeframe !== undefined && !isHigherTimeframe(timeframe, filterTimeframe)) {
      ctx.addIssue({
        code: 'custom',
        path: ['filterTimeframe'],
        message: 'The filter timeframe must be longer than the timeframe and made of whole candles of it',
      });
    }
    const bars = def.exits.timeExit?.bars;
    if (bars !== undefined && bars * timeframeMs(timeframe) > MAX_DAYS_MS) {
      ctx.addIssue({ code: 'custom', path: ['exits', 'timeExit'], message: 'A time exit is at most 30 days away' });
    }
    for (const level of ['low', 'medium', 'high'] as const) {
      if (def.params.risk.levels[level].leverage > def.leverage) {
        ctx.addIssue({
          code: 'custom',
          path: ['params', 'risk', 'levels', level, 'leverage'],
          message: "A risk level's leverage must not exceed the strategy's",
        });
      }
    }
  });

/** A definition as written in the repository (defaults may be left out). */
export type StrategyDefinitionInput = z.input<typeof strategyDefinitionSchema>;
/** A definition once validated, defaults filled. */
export type StrategyDefinition = z.output<typeof strategyDefinitionSchema>;

export type Distance = z.output<typeof distanceSchema>;
export type Target = z.output<typeof targetSchema>;
export type Sizing = z.output<typeof sizingSchema>;
export type Exits = z.output<typeof exitsSchema>;
export type Protections = z.output<typeof protectionsSchema>;
export type IndicatorDistance = z.output<typeof indicatorDistanceSchema>;
