/**
 * The trade ticket's chart (Agents 3-10c): the price over the range, with the lines of the order
 * drawn over it. A line far from the prices would squash them: it stays pinned to the edge it is
 * beyond, with an arrow, instead of stretching the scale.
 */

export type LevelKind = 'entry' | 'take-profit' | 'stop' | 'liquidation';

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
