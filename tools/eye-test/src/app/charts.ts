import {
  aggregate,
  BASE,
  DAY,
  MINUTE,
  TIMEFRAME_NAMES,
  TIMEFRAMES,
  type Candle,
  type Timeframe,
} from '../domain/candles.ts';
import { average, rsi, type Line } from '../domain/indicators.ts';
import type { Charts, ChartView } from './contract.ts';

/** Enough for a 200 day average under the daily candles shown. */
export const HISTORY = 450 * DAY;
const SHOWN = 400;

/** Hides which coin and when: prices start from 100 and times count from now. */
export interface Disguise {
  readonly now: number;
  /** Real prices times this are the prices shown. */
  readonly scale: number;
}

function chart(base: readonly Candle[], timeframe: Timeframe, { now, scale }: Disguise, shown: number): ChartView {
  // Averages need their own past: only as much as they use is built.
  const needed = (shown + 250) * TIMEFRAMES[timeframe];
  const newest = (base.at(-1)?.t ?? 0) + BASE;
  const start = Math.floor((newest - needed) / DAY) * DAY;
  const candles = aggregate(
    base.filter((x) => x.t >= start),
    timeframe,
  );
  const closes = candles.map((x) => x.c * scale);
  const last = candles.slice(-shown);
  const usual = last.reduce((sum, x) => sum + x.v, 0) / Math.max(last.length, 1);
  const tail = (line: Line): Line => line.slice(-shown);
  return {
    minutes: last.map((x) => (x.t - now) / MINUTE),
    open: last.map((x) => x.o * scale),
    high: last.map((x) => x.h * scale),
    low: last.map((x) => x.l * scale),
    close: last.map((x) => x.c * scale),
    volume: last.map((x) => (usual === 0 ? 0 : x.v / usual)),
    rsi: tail(rsi(closes)),
    average50: tail(average(closes, 50)),
    average200: tail(average(closes, 200)),
  };
}

/** `after` is how long the candles go beyond now: that many more are shown, so the past stays in view. */
export function drawCharts(base: readonly Candle[], disguise: Disguise, after = 0): Charts {
  const entries = TIMEFRAME_NAMES.map((name) => [
    name,
    chart(base, name, disguise, SHOWN + Math.ceil(after / TIMEFRAMES[name])),
  ]);
  return Object.fromEntries(entries) as Charts;
}
