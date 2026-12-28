import type { Timeframe } from '../domain/candles.ts';
import type { Line } from '../domain/indicators.ts';
import type { MomentRule } from '../domain/moments.ts';
import type { ExitReason, Plan, Side } from '../domain/trade.ts';
import type { Check, Summary } from '../domain/verdict.ts';

/** What the page and the server say to each other. Prices are scaled so that each question starts at 100. */

export interface DeckView {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  readonly practice: boolean;
  readonly answered: number;
  readonly questions: number;
}

/** One value per candle in every list. `minutes` counts from now: negative is the past. */
export interface ChartView {
  readonly minutes: readonly number[];
  readonly open: readonly number[];
  readonly high: readonly number[];
  readonly low: readonly number[];
  readonly close: readonly number[];
  /** 1 is the average volume of the candles shown. */
  readonly volume: readonly number[];
  readonly rsi: Line;
  readonly average50: Line;
  readonly average200: Line;
}

export type Charts = Readonly<Record<Timeframe, ChartView>>;

export interface QuestionView {
  readonly deck: DeckView;
  readonly finished: false;
  readonly number: number;
  readonly price: number;
  /** The average range of an hourly candle, in the same unit as the price: a first guess for stop and target. */
  readonly range: number;
  /** Cost of buying and selling at market, as a fraction of the price. */
  readonly costs: number;
  readonly waitedMinutes: number;
  readonly waitLeftMinutes: number;
  readonly holdHours: number;
  readonly fillHours: number;
  readonly reasons: readonly string[];
  readonly charts: Charts;
}

export interface FinishedView {
  readonly deck: DeckView;
  readonly finished: true;
}

export interface AnswerRequest {
  readonly question: number;
  readonly plan: Plan | null;
  readonly reasons: readonly string[];
  readonly note: string;
  readonly levels: readonly number[];
}

export interface OutcomeView {
  readonly status: 'passed' | 'never-filled' | 'closed';
  readonly trade: null | {
    readonly side: Side;
    readonly entry: number;
    readonly exit: number;
    readonly entryMinutes: number;
    readonly exitMinutes: number;
    readonly reason: ExitReason;
    /** Fractions of the entry price, and multiples of the risk, costs included. */
    readonly net: number;
    readonly risks: number;
  };
  /** The same charts, with what happened next. */
  readonly charts: Charts;
}

export interface Group {
  readonly by: string;
  readonly name: string;
  readonly summary: Summary;
}

export interface Reveal {
  readonly number: number;
  readonly coin: string;
  readonly at: string;
  readonly rule: MomentRule['kind'];
  readonly side: Side | null;
  readonly risks: number | null;
}

export interface ResultsView {
  readonly deck: DeckView;
  readonly passes: number;
  readonly neverFilled: number;
  readonly net: Summary;
  readonly doubleCosts: Summary;
  readonly free: Summary;
  /** The average result as a fraction of the position. */
  readonly averageReturn: number;
  readonly betterThanChance: number | null;
  readonly robot: { readonly name: string; readonly summary: Summary };
  readonly checks: readonly Check[];
  /** Null until the last question, and always for a practice deck. */
  readonly passed: boolean | null;
  readonly groups: readonly Group[];
  /** Coins and dates stay hidden until the last question. */
  readonly reveal: readonly Reveal[];
}
