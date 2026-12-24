import { hourColumn, hasHours, loadHours } from './hourly.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { figures, line, tStat, between, day, pct, type Daily } from './stats.ts';
import { dateOf, DAYS, loadPanel, median, sideCost, trades, window, type Coin } from './panel.ts';

/**
 * Second round, the last neighbour of L: the distance of every coin from the market, hour by hour, with the final recipe
 * of Qinvia (entry at 3, exit at 0, no change under a fifth, one decision every two hours). `node src/run-residual.ts`
 *
 * The market is BTC and the average coin; the slopes are measured on 20 days, the distance is summed over 30.
 */
const HOURS = DAYS * 24;
const TOP = 30;
const [FIT, STATE] = [20 * 24, 30 * 24];
const START = (day('2021-01-01') - dateOf(0)) / 3_600_000;

const coins = loadPanel();
/** The coins of each month, the ones traded the most. */
const groups = new Map<number, string[]>();
for (let i = START / 24; i < DAYS; i++) {
  if (new Date(dateOf(i)).getUTCDate() !== 1) continue;
  groups.set(i, [...coins.values()]
    .filter((c) => !c.symbol.includes('#') && hasHours(c.symbol) && i - c.first >= 90 && trades(c, i) && trades(c, i - 1))
    .map((c) => ({ c, volume: median(window(c.volume, i, 30)) }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, TOP)
    .map(({ c }) => c.symbol));
}
const names = [...new Set(['BTCUSDT', ...[...groups.values()].flat()])];
const index = new Map(names.map((s, k) => [s, k]));
const opens = names.map((s) => {
  const coin = coins.get(s) as Coin;
  const column = hourColumn(loadHours(s), 'open', dateOf(0), HOURS);
  return column.fill(NaN, (coin.last + 1) * 24);
});
/** The move of the hour that has just closed at `h`: its last price is the open of the next one, where we trade. */
const moves = opens.map((o) => Float64Array.from(o, (x, h) => Math.log(x / o[h - 1]!)));

function run(costs: number): { series: Daily; turnover: number; costs: number } {
  const series: Daily = [];
  let weights = new Map<number, number>();
  let group: number[] = [];
  let slopes: [number, number][] = [];
  let [equity, before, turnover, spent] = [1, 1, 0, 0];
  for (let h = START; h < HOURS - 1; h++) {
    const i = Math.floor(h / 24);
    if (h % 24 === 0 && groups.has(i)) group = groups.get(i)!.map((s) => index.get(s)!);
    if (h % 24 === 0 && group.length > 0) slopes = group.map((k) => regress(k, group, h));
    if (h % 2 === 0 && group.length > 0) {
      const wanted = new Map<number, number>();
      const market = means(group, h);
      group.forEach((k, n) => {
        const z = distance(k, h, slopes[n]!, market);
        const held = Math.sign(weights.get(k) ?? 0);
        if (Number.isNaN(z)) return;
        let side = held;
        if (Math.abs(z) > 3) side = z > 0 ? -1 : 1;
        else if (held !== 0 && z * held >= 0) side = 0;
        if (side !== 0) wanted.set(k, side);
      });
      const next = neutral(wanted, group, slopes);
      for (const k of new Set([...weights.keys(), ...next.keys()])) {
        const [old, now] = [weights.get(k) ?? 0, next.get(k) ?? 0];
        if (now !== 0 && Math.abs(now - old) < 0.2 * Math.abs(now)) next.set(k, old);
        else {
          turnover += Math.abs(now - old);
          const cost = (Math.abs(now - old) * sideCost(names[k]!) * costs) / 10_000;
          equity *= 1 - cost;
          spent += cost;
        }
      }
      weights = next;
    }
    let gain = 0;
    for (const [k, w] of weights) {
      const r = opens[k]![h + 1]! / opens[k]![h]! - 1;
      const rate = (coins.get(names[k]!)!.funding[i] || 0) / 24;
      if (!Number.isNaN(r)) gain += w * (r - rate);
    }
    equity *= 1 + gain;
    if ((h + 1) % 24 === 0 || h === HOURS - 2) {
      series.push([dateOf(i), equity / before - 1]);
      before = equity;
    }
  }
  const years = series.length / 365;
  return { series, turnover: turnover / years, costs: spent / years };
}

const averages = new Map<string, Float64Array>();
/** The mean move of the group in the hours up to `h`, kept by month because the group is the same. */
function means(group: readonly number[], h: number): Float64Array {
  const key = group.join();
  let all = averages.get(key);
  if (!all) {
    averages.clear();
    all = new Float64Array(HOURS).fill(NaN);
    averages.set(key, all);
  }
  for (let q = h; q > Math.max(1, h - STATE - 2) && Number.isNaN(all[q]!); q--) {
    let [sum, n] = [0, 0];
    for (const k of group) {
      const r = moves[k]![q]!;
      if (!Number.isNaN(r)) [sum, n] = [sum + r, n + 1];
    }
    all[q] = n === 0 ? 0 : sum / n;
  }
  return all;
}

/** Slopes of a coin on BTC and on the average coin, over the last 20 days. */
function regress(k: number, group: readonly number[], h: number): [number, number] {
  const market = means(group, h);
  const [own, btc] = [moves[k]!, moves[0]!];
  let [aa, ab, bb, ay, by] = [0, 0, 0, 0, 0];
  for (let q = h - FIT + 1; q <= h; q++) {
    const y = own[q]!;
    const a = btc[q]!;
    const b = market[q]!;
    if (Number.isNaN(y + a + b)) continue;
    aa += a * a;
    ab += a * b;
    bb += b * b;
    ay += a * y;
    by += b * y;
  }
  const det = aa * bb - ab * ab;
  return det === 0 ? [0, 0] : [(ay * bb - by * ab) / det, (by * aa - ay * ab) / det];
}

/** Where the sum of the last 30 days of unexplained moves stands against its own mean and width. */
function distance(k: number, h: number, [onBtc, onMarket]: readonly [number, number], market: Float64Array): number {
  const [own, btc] = [moves[k]!, moves[0]!];
  let x = 0;
  let sum = 0;
  let squares = 0;
  for (let q = h - STATE + 1; q <= h; q++) {
    x += own[q]! - onBtc * btc[q]! - onMarket * market[q]!;
    sum += x;
    squares += x * x;
  }
  const mean = sum / STATE;
  return (x - mean) / Math.sqrt(squares / STATE - mean * mean);
}

/** The same side for everybody, then the least change that leaves no exposure to the two factors; one unit in all. */
function neutral(wanted: ReadonlyMap<number, number>, group: readonly number[], slopes: readonly [number, number][]): Map<number, number> {
  if (wanted.size === 0) return new Map();
  const of = new Map(group.map((k, n) => [k, slopes[n]!]));
  let [aa, ab, bb, ay, by] = [0, 0, 0, 0, 0];
  for (const k of group) {
    const [a, b] = of.get(k)!;
    const w = wanted.get(k) ?? 0;
    [aa, ab, bb, ay, by] = [aa + a * a, ab + a * b, bb + b * b, ay + a * w, by + b * w];
  }
  const det = aa * bb - ab * ab;
  const [u, v] = [(ay * bb - by * ab) / det, (by * aa - ay * ab) / det];
  const raw = group.map((k): [number, number] => [k, (wanted.get(k) ?? 0) - u * of.get(k)![0] - v * of.get(k)![1]]);
  const whole = raw.reduce((s, [, w]) => s + Math.abs(w), 0);
  return new Map(raw.map(([k, w]) => [k, w / whole]));
}

const FROM = day('2024-01-01');
const net = run(Number(process.argv[2] ?? 1));
const gross = run(0);
console.log(line('residuals, after', between(net.series, FROM)), `turnover a year ${net.turnover.toFixed(0)} times, costs ${pct(-net.costs)}`);
console.log(line('   the same without costs', between(gross.series, FROM)));
console.log(line('   whole period without costs', gross.series));
const url = new URL('../output/second-L.json', import.meta.url);
const known = JSON.parse(readFileSync(url, 'utf8'));
known.near = [...known.near.filter((n: { name: string }) => n.name !== 'residuals, 1 hour'), { name: 'residuals, 1 hour', annual: figures(between(net.series, FROM)).annual, drawdown: figures(net.series).drawdown }];
known.residual = { net: figures(between(net.series, FROM)), gross: figures(between(gross.series, FROM)), t: tStat(net.series), turnover: net.turnover };
writeFileSync(url, JSON.stringify(known));
