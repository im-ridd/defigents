import { grid, type GridOptions } from './grid.ts';
import { DAY, total, type Regime } from './stats.ts';

/** Two checks of the grid: a path worked out by hand, and a fair coin toss, where a grid without costs earns nothing. */
const MINUTES = 300_000;
const free: GridOptions = { step: 0.01, levels: 3, phases: ['range'], limitBps: 0, marketBps: 0 };
const candles = (closes: readonly number[]) => {
  const out: number[] = [];
  closes.slice(1).forEach((close, i) => {
    const open = closes[i]!;
    out.push(i * MINUTES, open, Math.max(open, close), Math.min(open, close), close, 1);
  });
  return new Float64Array(out);
};
const always = (days: number) => new Map(Array.from({ length: days }, (_, i): [number, Regime] => [i * DAY, 'range']));

// 100 → 102.5 (sells at 101 and 102) → 99.5 (buys at 101 and 100): one step on each of two orders of 1/3.
const path = grid(candles([100, 102.5, 99.5]), new Map(), always(1), 0, free);
const units = 1000 / 3 / 100;
console.log('by hand', (1000 + units * (102 - 101) + units * (101 - 100)).toFixed(6), 'grid', path.book.equity(() => 99.5).toFixed(6), 'orders', path.orders);
// 100 → 104.5: sells at 101, 102, 103, everything closed at 104.
const broken = grid(candles([100, 104.5]), new Map(), always(1), 0, free);
console.log('by hand', (1000 - units * (3 + 2 + 1)).toFixed(6), 'grid', broken.book.equity(() => 104.5).toFixed(6), 'breaks', broken.breaks);

/** mulberry32: a small generator with a seed, so the check repeats. */
let seed = 42;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
// The price jumps `size` at a time: a level is passed by half a jump on average, which costs the grid that much per order.
for (const size of [0.001, 0.0005, 0.00025]) {
  const steps = Math.round((288 * 30 * 0.001 ** 2) / size ** 2);
  const results: number[] = [];
  let orders = 0;
  for (let run = 0; run < 300; run++) {
    const closes = [100];
    for (let i = 0; i < steps; i++) closes.push(closes.at(-1)! * (1 + (random() < 0.5 ? size : -size)));
    const r = grid(candles(closes), new Map(), always(Math.ceil(steps / 288) + 1), 0, free);
    orders += r.orders / 300;
    results.push(total(r.series.map(([, x]) => x)));
  }
  const mean = results.reduce((s, x) => s + x, 0) / results.length;
  const spread = Math.sqrt(results.reduce((s, x) => s + (x - mean) ** 2, 0) / (results.length - 1));
  console.log(`fair walk, jumps of ${size * 100}%: mean month ${(mean * 100).toFixed(2)}% ± ${((spread / Math.sqrt(300)) * 100).toFixed(2)}%, orders ${orders.toFixed(0)}, single month ${(spread * 100).toFixed(1)}%`);
}
