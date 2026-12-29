import type { Bar } from '../indicators/bar.ts';
import type { PositionSide } from '../strategy/events.ts';

/**
 * The break of a sideways range (docs/research/25-figure-del-grafico.md), frozen as it was measured: two highs at
 * about the same price and two lows too, one after the other, then the first close outside. Prices are
 * read in logarithms, and a break downwards is a break upwards of the price turned upside down.
 */

export const RANGE_BREAK = {
  /** Candles on each side of a turning point that do not go past it: it is known this many candles later. */
  swing: 6,
  /** Candles of the average true range every distance is counted in. */
  atr: 14,
  /** Highs (and lows) of a range are at most this far apart, and its height is more than `height`. */
  touch: 1,
  height: 3,
  /** A close this far past the other side ends the range. */
  floor: 1,
  stop: 2,
  target: 3,
  /** Candles after which the trade is closed anyway. */
  patience: 72,
} as const;

export interface RangeBreak {
  /** The candle whose close went out of the range: its place in the candles given. */
  readonly index: number;
  readonly side: PositionSide;
  readonly top: number;
  readonly bottom: number;
  /** When the first of the four turning points was (ms). */
  readonly from: number;
  /** The average true range at the break, in logarithms: a share of the price. */
  readonly atr: number;
}

/** A candle as seen by the side that buys: the short one looks at it upside down. */
interface View {
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

interface TurningPoint {
  readonly index: number;
  readonly value: number;
  readonly kind: 'high' | 'low';
}

/** Four turning points in a row that draw a range, the last a low. */
interface Range {
  readonly top: number;
  readonly bottom: number;
  readonly start: number;
  /** The candles that may break it: from the one that made it known, `until` excluded. */
  readonly known: number;
  readonly until: number;
}

function viewsOf(bars: readonly Bar[], side: PositionSide): View[] {
  return bars.map((bar) => {
    const [high, low, close] = [Math.log(bar.high), Math.log(bar.low), Math.log(bar.close)];
    return side === 'long' ? { high, low, close } : { high: -low, low: -high, close: -close };
  });
}

/** Wilder's average true range at every candle, in the units of the views. */
function rangesOf(views: readonly View[]): number[] {
  const out: number[] = [];
  let before: View | undefined;
  for (const view of views) {
    const last = before?.close ?? view.close;
    const reach = Math.max(view.high, last) - Math.min(view.low, last);
    const average = out.at(-1);
    out.push(average === undefined ? reach : average + (reach - average) / RANGE_BREAK.atr);
    before = view;
  }
  return out;
}

/** The turning points in order; a candle can be both, its high first. */
function turningPoints(views: readonly View[]): TurningPoint[] {
  const { swing } = RANGE_BREAK;
  const points: TurningPoint[] = [];
  for (let index = swing; index + swing < views.length; index += 1) {
    const around = views.slice(index - swing, index + swing + 1);
    const middle = views[index];
    if (middle === undefined) break;
    const { high, low } = middle;
    if (around.every((v) => v.high <= high)) points.push({ index, value: high, kind: 'high' });
    if (around.every((v) => v.low >= low)) points.push({ index, value: low, kind: 'low' });
  }
  return points;
}

/** Adds a turning point to an alternating sequence; of two of the same kind the more extreme stays. Null: nothing new. */
function extended(points: readonly TurningPoint[], next: TurningPoint): readonly TurningPoint[] | null {
  const last = points.at(-1);
  if (last?.kind !== next.kind) return [...points.slice(-3), next];
  const further = next.kind === 'high' ? next.value > last.value : next.value < last.value;
  return further ? [...points.slice(0, -1), next] : null;
}

/** The range the last four turning points draw, if they do. */
function rangeOf(points: readonly TurningPoint[], ranges: readonly number[]): Range | null {
  const [firstHigh, firstLow, high, low] = points;
  if (firstHigh === undefined || firstLow === undefined || high === undefined || low?.kind !== 'low') return null;
  const known = low.index + RANGE_BREAK.swing;
  const atr = ranges[known];
  if (atr === undefined) return null;
  const level = (a: TurningPoint, b: TurningPoint): boolean => Math.abs(a.value - b.value) < RANGE_BREAK.touch * atr;
  if (!level(firstHigh, high) || !level(firstLow, low) || high.value - low.value <= RANGE_BREAK.height * atr)
    return null;
  return {
    top: Math.max(firstHigh.value, high.value),
    bottom: Math.min(firstLow.value, low.value),
    start: firstHigh.index,
    known,
    until: known + 2 * (low.index - firstLow.index),
  };
}

/** The first close above the range, unless one falls well under it before. */
function breakOf(range: Range, views: readonly View[], ranges: readonly number[]): number | null {
  const floor = range.bottom - RANGE_BREAK.floor * (ranges[range.known] ?? 0);
  const after = views.slice(range.known, range.until);
  const out = after.findIndex(({ close }) => close < floor || close > range.top);
  const outside = after[out];
  return outside === undefined || outside.close < floor ? null : range.known + out;
}

function breaksOf(bars: readonly Bar[], side: PositionSide): RangeBreak[] {
  const views = viewsOf(bars, side);
  const ranges = rangesOf(views);
  const found = new Map<number, RangeBreak>();
  let points: readonly TurningPoint[] = [];
  for (const point of turningPoints(views)) {
    const next = extended(points, point);
    if (next === null) continue;
    points = next;
    const range = rangeOf(points, ranges);
    const index = range === null ? null : breakOf(range, views, ranges);
    if (range === null || index === null) continue;
    const from = bars[range.start]?.time;
    const atr = ranges[index];
    if (from === undefined || atr === undefined) continue;
    const [top, bottom] = side === 'long' ? [range.top, range.bottom] : [-range.bottom, -range.top];
    found.set(index, { index, side, top: Math.exp(top), bottom: Math.exp(bottom), from, atr });
  }
  return [...found.values()];
}

/** Every break of a range in some closed candles, oldest first, both ways. */
export function rangeBreaks(bars: readonly Bar[]): RangeBreak[] {
  return [...breaksOf(bars, 'long'), ...breaksOf(bars, 'short')].sort((a, b) => a.index - b.index);
}
