import { z } from 'zod';

/**
 * The Eye test (ADR 0061): decisions on real charts of the past, for the platform's own account. Prices are scaled so
 * that each question starts at 100 and times count from now: the coin and the date come out after the last question.
 */

export const eyeTestDeckView = z.object({
  id: z.string(),
  title: z.string(),
  question: z.string(),
  /** A practice deck gives no verdict. */
  practice: z.boolean(),
  answered: z.number().int(),
  questions: z.number().int(),
});
export type EyeTestDeckView = z.infer<typeof eyeTestDeckView>;

export const eyeTestDecksResponse = z.object({ decks: z.array(eyeTestDeckView) });
export type EyeTestDecksResponse = z.infer<typeof eyeTestDecksResponse>;

const numbers = z.array(z.number());
/** Null until there are enough candles. */
const line = z.array(z.number().nullable());

/** One value per candle in every list. */
export const eyeTestChart = z.object({
  /** From now: negative is the past. */
  minutes: numbers,
  open: numbers,
  high: numbers,
  low: numbers,
  close: numbers,
  /** 1 is the average volume of the candles shown. */
  volume: numbers,
  rsi: line,
  average50: line,
  average200: line,
});
export type EyeTestChart = z.infer<typeof eyeTestChart>;

export const eyeTestCharts = z.object({
  '5m': eyeTestChart,
  '15m': eyeTestChart,
  '1h': eyeTestChart,
  '4h': eyeTestChart,
  '1d': eyeTestChart,
});
export type EyeTestCharts = z.infer<typeof eyeTestCharts>;

export const eyeTestQuestion = z.object({
  /** From 0. */
  number: z.number().int(),
  price: z.number(),
  /** The average range of an hourly candle, in the unit of the price: a first guess for stop and target. */
  range: z.number(),
  /** Cost of buying and selling at market, as a fraction of the price. */
  costs: z.number(),
  waitedMinutes: z.number().int(),
  waitLeftMinutes: z.number().int(),
  fillHours: z.number().int(),
  holdHours: z.number().int(),
  reasons: z.array(z.string()),
  charts: eyeTestCharts,
});
export type EyeTestQuestion = z.infer<typeof eyeTestQuestion>;

export const eyeTestQuestionResponse = z.object({
  deck: eyeTestDeckView,
  /** Null after the last question. */
  question: eyeTestQuestion.nullable(),
});
export type EyeTestQuestionResponse = z.infer<typeof eyeTestQuestionResponse>;

/** Which question the page shows, and how long it was watched: refused when another device went on meanwhile. */
const shown = { question: z.number().int().nonnegative(), waitedMinutes: z.number().int().nonnegative() };

export const eyeTestWaitBody = z.object({ ...shown, minutes: z.number().int().positive() });
export type EyeTestWaitBody = z.infer<typeof eyeTestWaitBody>;

const side = z.enum(['long', 'short']);
const price = z.number().positive().max(1_000_000);

export const eyeTestAnswerBody = z.object({
  ...shown,
  /** Null is a pass; a null limit buys or sells at market. */
  plan: z.object({ side, limit: price.nullable(), stop: price, target: price }).nullable(),
  reasons: z.array(z.string().max(40)).max(20),
  note: z.string().trim().max(300),
  /** Supports and resistances drawn on the chart. */
  levels: z.array(price).max(50),
});
export type EyeTestAnswerBody = z.infer<typeof eyeTestAnswerBody>;

export const eyeTestOutcomeResponse = z.object({
  status: z.enum(['passed', 'never-filled', 'closed']),
  trade: z
    .object({
      side,
      entry: z.number(),
      exit: z.number(),
      /** From the decision. */
      entryMinutes: z.number(),
      exitMinutes: z.number(),
      reason: z.enum(['stop', 'target', 'time']),
      /** A fraction of the entry price, and multiples of what was at risk; costs included. */
      net: z.number(),
      risks: z.number(),
    })
    .nullable(),
  /** The same charts, with what happened next. */
  charts: eyeTestCharts,
});
export type EyeTestOutcomeResponse = z.infer<typeof eyeTestOutcomeResponse>;

/** Results in multiples of the risk. */
export const eyeTestSummary = z.object({
  count: z.number().int(),
  won: z.number().int(),
  mean: z.number(),
  total: z.number(),
  /** The mean over its own uncertainty; null with fewer than two trades. */
  t: z.number().nullable(),
});
export type EyeTestSummary = z.infer<typeof eyeTestSummary>;

const rule = z.enum(['any', 'stretched-rsi', 'sharp-move', 'breakout']);

export const eyeTestResultsResponse = z.object({
  deck: eyeTestDeckView,
  passes: z.number().int(),
  neverFilled: z.number().int(),
  net: eyeTestSummary,
  doubleCosts: eyeTestSummary,
  free: eyeTestSummary,
  /** The average result as a fraction of the position. */
  averageReturn: z.number(),
  /** The share of times the same orders on random questions do worse; null before two questions. */
  betterThanChance: z.number().nullable(),
  /** A simple rule on every question: against or with the last four hours. */
  robot: z.object({ rule: z.enum(['against-move', 'with-move']), summary: eyeTestSummary }),
  checks: z.array(z.object({ label: z.string(), passed: z.boolean() })),
  /** Null until the last question, and always for a practice deck. */
  passed: z.boolean().nullable(),
  groups: z.array(z.object({ by: z.string(), name: z.string(), summary: eyeTestSummary })),
  /** Empty until the last question. */
  reveal: z.array(
    z.object({
      number: z.number().int(),
      coin: z.string(),
      at: z.string(),
      rule,
      side: side.nullable(),
      risks: z.number().nullable(),
    }),
  ),
});
export type EyeTestResultsResponse = z.infer<typeof eyeTestResultsResponse>;
