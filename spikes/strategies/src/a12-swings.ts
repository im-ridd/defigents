import { readFileSync } from 'node:fs';
import { decimal } from '../../../packages/core/src/index.ts';
import { BtcSwings } from '../../../packages/strategies/src/market/btc-swings.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { DAY } from './stats.ts';

/** Agents 12: the calm measure of the app against the one of research 17 (`output/r23/ratio.json`), day by day. `node src/a12-swings.ts` */
const python = new Map(Object.entries(JSON.parse(readFileSync(new URL('../output/r23/ratio.json', import.meta.url), 'utf8')) as Record<string, number>).map(([d, r]) => [Number(d), r]));
const days = dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY));
const app = new BtcSwings(days.map(([t, c]) => ({ start: new Date(t), close: decimal(c.toFixed(8)) })));
console.log('closes from', new Date(days[0]![0]).toISOString().slice(0, 10), 'to', new Date(days.at(-1)![0]).toISOString().slice(0, 10));
const rows = new Map<number, { days: number; other: string[]; most: number }>();
for (const [day, ratio] of python) {
  if (day * DAY < Date.UTC(2020, 0, 1)) continue;
  const mine = app.at(day * DAY);
  const year = new Date(day * DAY).getUTCFullYear();
  const row = rows.get(year) ?? { days: 0, other: [], most: 0 };
  rows.set(year, row);
  row.days++;
  row.most = Math.max(row.most, Math.abs((mine?.ratio ?? 99) - ratio));
  if (mine?.state !== (ratio <= 1 ? 'calm' : 'agitated')) row.other.push(new Date(day * DAY).toISOString().slice(5, 10));
}
for (const [year, r] of rows) console.log(year, `${r.days} days, state different on ${r.other.length} ${r.other.join(' ')}, largest difference of the ratio ${r.most.toExponential(1)}`);

// The same rule on the very closes of the research (`python src/a12_closes.py`): any difference would be an error of the app's code.
const theirs = JSON.parse(readFileSync(new URL('../output/r17/btc-closes.json', import.meta.url), 'utf8')) as [number, number][];
const again = new BtcSwings(theirs.map(([d, c]) => ({ start: new Date(d * DAY), close: decimal(c.toFixed(10)) })));
const both = [...python].map(([d, r]) => [again.at(d * DAY), r] as const);
const wrong = both.filter(([p, r]) => p?.state !== (r <= 1 ? 'calm' : 'agitated')).length;
console.log(`on the research's own closes: ${both.length} days, state different on ${wrong}, largest difference of the ratio ${Math.max(...both.map(([p, r]) => Math.abs((p?.ratio ?? 99) - r))).toExponential(1)}`);
