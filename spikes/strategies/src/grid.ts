import { Book } from './book.ts';
import { HOUR } from './candles.ts';
import { DAY, type Daily, type Regime } from './stats.ts';

/**
 * Candidate E: a neutral grid of limit orders. Sells above and buys below the starting price; each level crossed adds
 * one order, and the opposite order is always one step behind. One step beyond the last level everything is closed at
 * market and the grid starts again from there.
 */
export interface GridOptions {
  step: number;
  levels: number;
  /** Active only on the days when the coin's own phase is one of these. */
  phases: readonly Regime[];
  limitBps: number;
  marketBps: number;
  /** Inside a candle, the farthest extreme first (only to see how much the assumed path matters). */
  farFirst?: boolean;
}

export interface GridResult {
  series: Daily;
  book: Book;
  /** Limit orders filled, grids closed beyond the last level, days with an active grid. */
  orders: number;
  breaks: number;
  active: number;
}

interface Grid {
  centre: number;
  /** Level of the last order filled: −levels to +levels; the position is the opposite of it. */
  level: number;
  units: number;
}

export function grid(raw: Float64Array, funding: ReadonlyMap<number, number>, phase: ReadonlyMap<number, Regime>, from: number, o: GridOptions): GridResult {
  const book = new Book(1000);
  const result: GridResult = { series: [], book, orders: 0, breaks: 0, active: 0 };
  let current: Grid | undefined;
  const flat = (price: number) => book.trade('coin', -(book.units.get('coin') ?? 0), price, o.marketBps);
  const start = (price: number): Grid => ({ centre: price, level: 0, units: book.equity(() => price) / o.levels / price });
  const priceOf = (g: Grid, level: number) => g.centre * (1 + level * o.step);

  /** The price goes straight to `to`: every level it passes (not only touches) fills its order. */
  const move = (to: number, gap = false) => {
    for (;;) {
      const g = current!;
      const side = to > priceOf(g, g.level + 1) ? 1 : to < priceOf(g, g.level - 1) ? -1 : 0;
      if (side === 0) return;
      const next = priceOf(g, g.level + side);
      if (Math.abs(g.level + side) > o.levels) {
        const price = gap ? to : next;
        flat(price);
        result.breaks += 1;
        current = start(price);
        continue;
      }
      book.trade('coin', -side * g.units, next, o.limitBps);
      g.level += side;
      result.orders += 1;
    }
  };

  let [before, today] = [1000, -1];
  for (let i = 0; i < raw.length; i += 6) {
    const t = raw[i]!;
    if (t < from) continue;
    const [open, high, low, close] = [raw[i + 1]!, raw[i + 2]!, raw[i + 3]!, raw[i + 4]!];
    const day = Math.floor(t / DAY) * DAY;
    if (day !== today) {
      today = day;
      const now = phase.get(day);
      const on = now !== undefined && o.phases.includes(now);
      if (!on && current) {
        flat(open);
        current = undefined;
      }
      if (on && !current) current = start(open);
      if (on) result.active += 1;
      result.series.push([day, 0]);
    }
    if (current) {
      if (t % HOUR === 0) book.pay('coin', funding.get(t) ?? 0, open);
      const lowFirst = open - low < high - open !== (o.farFirst ?? false);
      move(open, true);
      move(lowFirst ? low : high);
      move(lowFirst ? high : low);
      move(close);
    }
    if (raw[i + 6] === undefined || Math.floor(raw[i + 6]! / DAY) * DAY !== today) {
      const equity = book.equity(() => close);
      result.series.at(-1)![1] = equity / before - 1;
      book.endDay(day, before);
      before = equity;
    }
  }
  return result;
}
