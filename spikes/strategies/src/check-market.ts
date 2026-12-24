import assert from 'node:assert/strict';
import type { Candle } from './candles.ts';
import { candles, follow, HOUR, rsi, sma, wilder } from './market.ts';
import { DAY, day, total } from './stats.ts';

/** The single-market runner on paths worked out by hand: `node src/check-market.ts`. */
const near = (a: number, b: number, name: string) => {
  assert.ok(Math.abs(a - b) < 1e-9, `${name}: ${a} instead of ${b}`);
  console.log('ok', name);
};
const START = day('2024-01-01');
const path = (rows: [number, number, number, number][]): Candle[] => rows.map(([o, h, l, c], i) => ({ t: START + i * DAY, o, h, l, c, v: 1 }));
const end = (run: { series: [number, number][] }) => total(run.series.map(([, r]) => r));

const flat = path([[100, 100, 100, 100], [100, 120, 100, 110], [110, 112, 80, 90], [90, 95, 85, 95]]);
near(end(follow(flat, { want: () => 1 }, { from: START + DAY, bps: 0 })), 95 / 100 - 1, 'long and hold');
near(end(follow(flat, { want: () => -1 }, { from: START + DAY, bps: 0 })), 1 - 95 / 100, 'short and hold: fixed quantity');
near(end(follow(flat, { want: () => 1 }, { from: START + DAY, bps: 10 })), 0.95 - 0.001 - 1, 'one order at 10 basis points');
near(end(follow(flat, { want: (i) => (i === 1 ? 1 : undefined), stop: 0.1 }, { from: START + DAY, bps: 0 })), -0.1, 'stop at 90 inside the second day');
const gap = path([[100, 100, 100, 100], [100, 101, 99, 100], [80, 85, 75, 84]]);
near(end(follow(gap, { want: (i) => (i === 1 ? 1 : undefined), stop: 0.1 }, { from: START + DAY, bps: 0 })), -0.2, 'stop after a gap, at the open');
const hours = new Map([[START + DAY, 0.001], [START + DAY + 5 * HOUR, 0.002]]);
near(end(follow(flat, { want: () => 1 }, { from: START + DAY, bps: 0, funding: hours })), 0.95 - 0.003 - 1, 'a long pays the funding of its hours');
near(sma([1, 2, 3, 4], 2)[3]!, 3.5, 'moving average');
near(wilder([1, 2, 3, 4], 2)[3]!, 3.125, "Wilder's average");
near(rsi([10, 11, 10, 12], 2)[3]!, 100 - 100 / (1 + 1.25 / 0.25), 'RSI of 2');
const [five, daily] = [candles('BTC', HOUR), candles('BTC', DAY)];
near(five.filter((b) => Math.floor(b.t / DAY) * DAY === START).at(-1)!.c, daily.find((b) => b.t === START)!.c, 'hourly and daily candles close together');
