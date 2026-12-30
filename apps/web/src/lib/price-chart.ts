/**
 * The charts of the trade ticket (Agents 3-10c) and of a bot: the price, with the lines of the order
 * or of the strategy drawn over it. A line far from the prices would squash them: it stays pinned to the edge it is
 * beyond, with an arrow, instead of stretching the scale.
 */

export type LevelKind =
  'now' | 'held' | 'entry' | 'entry-long' | 'entry-short' | 'take-profit' | 'stop' | 'exit' | 'liquidation' | 'range';

export interface ChartLevel {
  kind: LevelKind;
  label: string;
  price: number;
}

export interface PlacedLevel extends ChartLevel {
  /** Where it sits: inside the scale, or pinned above or below it. */
  at: 'inside' | 'above' | 'below';
}

export interface ChartScale {
  min: number;
  max: number;
  levels: PlacedLevel[];
}

/** How far past the prices a line may sit and still widen the scale: half their span. */
const REACH = 0.5;

function finite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function chartScale(prices: readonly number[], levels: readonly ChartLevel[]): ChartScale | null {
  const seen = prices.filter(finite);
  if (seen.length === 0) return null;
  const low = Math.min(...seen);
  const high = Math.max(...seen);
  const reach = (high - low || high * 0.01) * REACH;
  const near = levels.filter((l) => finite(l.price) && l.price >= low - reach && l.price <= high + reach);
  const min = Math.min(low, ...near.map((l) => l.price));
  const max = Math.max(high, ...near.map((l) => l.price));
  const placed = levels
    .filter((l) => finite(l.price))
    .map((l): PlacedLevel => {
      if (l.price > max) return { ...l, at: 'above' };
      if (l.price < min) return { ...l, at: 'below' };
      return { ...l, at: 'inside' };
    });
  return { min, max, levels: placed };
}

/**
 * The candles with the last one closing at the live mark (3-10i): the chart is read every 30 s, the
 * mark every 5, so its end follows the price meanwhile. The last candle's high and low widen to it.
 */
export function withLiveClose<T extends { high: string; low: string; close: string }>(
  candles: readonly T[],
  mark: string | null,
): readonly T[] {
  const last = candles.at(-1);
  const price = Number(mark);
  if (last === undefined || mark === null || !finite(price)) return candles;
  const high = price > Number(last.high) ? mark : last.high;
  const low = price < Number(last.low) ? mark : last.low;
  return [...candles.slice(0, -1), { ...last, high, low, close: mark }];
}
