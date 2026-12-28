import { writeFileSync } from 'node:fs';
import { engineRun } from './existing.ts';
import { DAY } from './stats.ts';

/** Research 17: every trade of a bot of the app from the real engine, with the costs once or twice. `node src/r17-trades.ts breakout BTC 1` */
const [strategy, coin, fees] = process.argv.slice(2) as [string, string, string];
const first = coin === 'SOL' ? Date.UTC(2021, 0, 1) : Date.UTC(2020, 3, 1);
const periods = Array.from({ length: 7 }, (_, i) => 2020 + i)
  .filter((y) => Date.UTC(y + 1, 0, 1) > first)
  .map((y): [number, number] => [Math.max(first, Date.UTC(y, 0, 1)), Math.min(Date.UTC(2026, 11, 23), Date.UTC(y + 1, 0, 1))]);
const series: [number, number][] = [];
const trades: unknown[] = [];
for (const part of engineRun(strategy, coin, periods, Number(fees))) {
  let before = 1000;
  for (const p of part.curve.filter((q) => q.time > part.from)) {
    series.push([p.time - DAY, Number(p.equity) / before - 1]);
    before = Number(p.equity);
  }
  trades.push(...part.trades.map((t) => ({ side: t.side, open: t.openedAt, close: t.closedAt, size: Number(t.size), entry: Number(t.entryPrice), net: Number(t.net) })));
}
writeFileSync(new URL(`../output/r17/trades-${strategy}-${coin}-${fees}.json`, import.meta.url), JSON.stringify({ series, trades }));
console.log(strategy, coin, fees, trades.length);
