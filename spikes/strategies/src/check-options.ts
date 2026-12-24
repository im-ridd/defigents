import { readFileSync } from 'node:fs';
import { besideTheBots } from './bench.ts';
import { sellVolatility, volatility } from './run-options.ts';
import { median } from './panel.ts';
import { between, byYear, day, drawdown, figures, line, pct, type Daily } from './stats.ts';

/**
 * Idea V with the prices options really sold for on Deribit (`fetch-options.ts`), a check decided after the results: the
 * index used as a price is dearer than the options close to the price of BTC. `node src/check-options.ts`
 */
type Row = [number, number, number, 'C' | 'P', number, number, 'buy' | 'sell'];
const NEAR = 0.03;
const index = volatility('dvol');
const lines = readFileSync(new URL('../output/context/options.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean);
const sold = new Map<number, number>();
const spreads: number[] = [];
const counts: number[] = [];
for (const [t, rows] of lines.map((l): [number, Row[]] => JSON.parse(l)).sort((a, b) => a[0] - b[0])) {
  const near = rows.filter((r) => Math.abs(Math.log(r[2] / r[5])) < NEAR);
  const [bids, asks] = (['sell', 'buy'] as const).map((side) => near.filter((r) => r[6] === side).map((r) => r[4]));
  if (!index.has(t) || bids!.length < 3) continue;
  sold.set(t, index.get(t)! - median(bids!));
  counts.push(near.length);
  if (asks!.length >= 3) spreads.push(median(asks!) - median(bids!));
}
const known = [...sold.keys()];
const usual = median([...sold.values()]);
console.log(`${known.length} days with real sales, first ${new Date(known[0]!).toISOString().slice(0, 10)}, ${median(counts)} trades a day; index above the options sold: median ${usual.toFixed(2)} points; bought above sold ${median(spreads).toFixed(2)}`);
for (const y of [2024, 2025, 2026]) console.log(`  ${y}: ${median([...sold].filter(([t]) => new Date(t).getUTCFullYear() === y).map(([, v]) => v)).toFixed(2)} points`);

/** The gap of the last 30 days known; before the first one, the median of them all. */
function lately(t: number): number {
  const last = known.filter((k) => k <= t).slice(-30).map((k) => sold.get(k)!);
  return last.length === 0 ? usual : median(last);
}
const real = (t: number, today: number) => ({ sold: today - (sold.get(t) ?? lately(t)), worth: today - lately(t) });
const yearly = (s: Daily) => [...byYear(s)].map(([y, f]) => `${y} ${pct(f.total)} (${pct(-f.drawdown)})`).join('  ');
const show = (name: string, s: Daily) => {
  console.log(line(name, s), '| twice the capital', pct(figures(s.map(([t, r]) => [t, 2 * r])).annual), pct(-drawdown(s.map(([, r]) => 2 * r))));
};
const parts: [string, Daily][] = [
  ['price of the index, as declared', sellVolatility({ size: 1 }).series],
  ['prices really sold at', sellVolatility({ size: 1, real }).series],
  ['   with double costs', sellVolatility({ size: 1, real, k: 2 }).series],
];
for (const [name, s] of parts) show(name, s);
for (const [name, s] of parts) show(`${name}, days with real sales`, between(s, known[0]!));
const main = parts[1]![1];
console.log('years', yearly(main));
// The same index from March 2021, with the two crashes of 2022 inside; the gap is known only from November 2024.
const long = volatility('dvol-long');
const differ = [...index].filter(([t, v]) => long.has(t) && Math.abs(long.get(t)! - v) > 0.01);
console.log(`\nfrom 2021: ${long.size} days; days where the two copies of the index differ: ${differ.length} of ${index.size}`);
const share = median([...sold].map(([t, v]) => v / index.get(t)!));
const cheaper = (_: number, today: number) => ({ sold: today * (1 - share), worth: today * (1 - share) });
const since: [string, Daily][] = [
  ['from 2021, price of the index', sellVolatility({ size: 1, index: long }).series],
  [`from 2021, ${pct(share)} below the index`, sellVolatility({ size: 1, index: long, real: cheaper }).series],
  ['   with double costs', sellVolatility({ size: 1, index: long, real: cheaper, k: 2 }).series],
];
for (const [name, s] of since) {
  show(name, s);
  console.log('   ', yearly(s));
  for (const from of ['2023-01-01', '2024-01-01']) show(`      since ${from.slice(0, 4)}`, between(s, day(from)));
}
console.log('next to the eight bots, at the prices really sold at:', besideTheBots(since[1]![1]));
const worst = [...since[1]![1]].sort((a, b) => a[1] - b[1]).slice(0, 8);
console.log('worst days', worst.map(([t, r]) => `${new Date(t).toISOString().slice(0, 10)} ${pct(r)}`).join(', '));
