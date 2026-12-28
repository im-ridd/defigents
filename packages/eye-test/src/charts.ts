import { defaultIndicators, indicatorSeries, type Bar, type IndicatorSpec } from '@defigents/strategies';
import { MINUTE, TIMEFRAME_NAMES, type Timeframe } from './bars.ts';
import { barsIn, barsUntil, SHOWN, WARM_UP, type QuestionBars } from './question.ts';

/** A value per candle; null until there is enough history. */
export type Line = (number | null)[];

/** One value per candle in every list. `minutes` counts from the decision: negative is the past. */
export interface ChartView {
  minutes: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  /** 1 is the average volume of the candles shown. */
  volume: number[];
  rsi: Line;
  average50: Line;
  average200: Line;
}

export type Charts = Record<Timeframe, ChartView>;

/** Hides which coin and when: prices start from 100 and times count from now. */
export interface Disguise {
  readonly now: number;
  /** Real prices times this are the prices shown. */
  readonly scale: number;
}

const INDICATORS = defaultIndicators();

export function lineOf(spec: IndicatorSpec, bars: readonly Bar[]): Line {
  return indicatorSeries(INDICATORS.create(spec), bars).map((x) => x?.value ?? null);
}

/** Six figures: a chart shows fewer, and the page weighs half as much. */
const short = (x: number): number => Number(x.toPrecision(6));

function chart(bars: readonly Bar[], { now, scale }: Disguise, shown: number): ChartView {
  const last = bars.slice(-shown);
  const usual = last.reduce((sum, x) => sum + x.volume, 0) / Math.max(last.length, 1);
  const prices = (pick: (x: Bar) => number): number[] => last.map((x) => short(pick(x) * scale));
  const line = (spec: IndicatorSpec, times: number): Line =>
    lineOf(spec, bars)
      .slice(-shown)
      .map((x) => (x === null ? null : short(x * times)));
  return {
    minutes: last.map((x) => (x.time - now) / MINUTE),
    open: prices((x) => x.open),
    high: prices((x) => x.high),
    low: prices((x) => x.low),
    close: prices((x) => x.close),
    volume: last.map((x) => (usual === 0 ? 0 : Number((x.volume / usual).toPrecision(3)))),
    rsi: line({ type: 'rsi' }, 1),
    average50: line({ type: 'sma', params: { period: 50 } }, scale),
    average200: line({ type: 'sma', params: { period: 200 } }, scale),
  };
}

/** The charts at an instant. What goes past the decision is shown on top of the usual candles: the past stays in view. */
export function drawCharts(bars: QuestionBars, disguise: Disguise, until = disguise.now): Charts {
  const entries = TIMEFRAME_NAMES.map((name) => {
    const shown = SHOWN + barsIn(until - disguise.now, name);
    return [name, chart(barsUntil(bars, until, name, shown + WARM_UP), disguise, shown)];
  });
  return Object.fromEntries(entries) as Charts;
}
