import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { boost } from './boost.ts';
import { judgeIdea } from './idea.ts';
import { atr, candles, costOf, ema, follow, fundingOf, HOUR, rsi, sma, type Run } from './market.ts';
import { day, mean, std } from './stats.ts';

/**
 * Second round, Y: gradient boosting on hourly prices, trained on 12 months, the cost filter chosen on 3, traded on 3,
 * after Bysik and Ślepaczuk 2026. `node src/run-learning.ts BTC|ETH|SOL`, then `node src/run-learning.ts judge`.
 */
const WINDOWS = [3, 6, 12, 24, 48, 72, 168, 336];
const FILTERS = [0.5, 1, 1.5, 2];
const START = Date.UTC(2020, 0, 1);

const rolling = (v: readonly number[], n: number) => {
  const total = sma(v, n);
  return total.map((x) => x * n);
};

/** The indicator families of the source, each over the eight windows. */
function families(coin: string): { fixed: number[][]; groups: number[][][]; closes: number[] } {
  const bars = candles(coin, HOUR);
  const c = bars.map((b) => b.c);
  const v = bars.map((b) => b.v);
  const move = c.map((x, i) => (i === 0 ? 0 : Math.log(x / c[i - 1]!)));
  const typical = bars.map((b) => (b.h + b.l + b.c) / 3);
  const flow = move.map((x, i) => Math.sign(x) * v[i]!);
  const squares = move.map((x) => x * x);
  const price2 = c.map((x) => x * x);
  const day24 = sma(v, 24);
  const of = (make: (n: number) => number[]) => WINDOWS.map(make);
  const groups = [
    of((n) => rsi(c, n)),
    of((n) => c.map((x, i) => x / (c[i - n] ?? NaN) - 1)),
    of((n) => sma(c, n).map((m, i) => c[i]! / m - 1)),
    of((n) => {
      const [fast, slow] = [ema(c, n), ema(c, 2 * n)];
      return fast.map((x, i) => (x - slow[i]!) / c[i]!);
    }),
    of((n) => atr(bars, n).map((x, i) => x / c[i]!)),
    of((n) => sma(squares, n).map(Math.sqrt)),
    of((n) => {
      const [m, s] = [sma(c, n), sma(price2, n)];
      return m.map((x, i) => (c[i]! - x) / (Math.sqrt(Math.max(1e-12, s[i]! - x * x)) || NaN));
    }),
    of((n) => {
      const [value, volume] = [rolling(typical.map((x, i) => x * v[i]!), n), rolling(v, n)];
      return value.map((x, i) => (c[i]! * volume[i]!) / x - 1);
    }),
    of((n) => {
      const [signed, volume] = [rolling(flow, n), rolling(v, n)];
      return signed.map((x, i) => x / volume[i]!);
    }),
    of((n) => {
      const up = rolling(typical.map((x, i) => (i > 0 && x > typical[i - 1]! ? x * v[i]! : 0)), n);
      const all = rolling(typical.map((x, i) => x * v[i]!), n);
      return up.map((x, i) => x / all[i]!);
    }),
  ];
  const fixed = [
    ...[0, 1, 2, 3, 4, 5].map((lag) => move.map((_, i) => move[i - lag] ?? 0)),
    bars.map((b) => (b.h - b.l) / b.c),
    bars.map((b) => b.c / b.o - 1),
    v.map((x, i) => x / day24[i]!),
  ];
  return { fixed, groups, closes: c };
}

function ranks(v: ArrayLike<number>): Float64Array {
  const order = Array.from(v, (_, i) => i).sort((a, b) => v[a]! - v[b]!);
  const out = new Float64Array(v.length);
  order.forEach((i, r) => (out[i] = r));
  return out;
}
function link(a: Float64Array, b: Float64Array): number {
  const m = (a.length - 1) / 2;
  let [cross, own] = [0, 0];
  for (let i = 0; i < a.length; i++) [cross, own] = [cross + (a[i]! - m) * (b[i]! - m), own + (a[i]! - m) ** 2];
  return Math.abs(cross / own);
}
/** The window of a family that follows the next hour best in the four quarters of the training year. */
function pick(group: readonly Float64Array[], target: Float64Array, from: number, to: number): Float64Array {
  const size = Math.floor((to - from) / 4);
  const place = new Float64Array(group.length);
  for (let q = 0; q < 4; q++) {
    const [a, b] = [from + q * size, from + (q + 1) * size];
    const next = ranks(target.subarray(a, b));
    const links = group.map((g) => link(ranks(g.subarray(a, b)), next));
    ranks(links.map((x) => -x)).forEach((r, k) => (place[k]! += r));
  }
  return group[place.indexOf(Math.min(...place))]!;
}

/** Follows the forecasts: a position changes only when the forecast is worth `filter` times the cost of the change. */
function positions(forecast: Float64Array, from: number, to: number, filter: number, below: number, cost: number): Int8Array {
  const out = new Int8Array(to - from);
  let held = 0;
  for (let i = from; i < to; i++) {
    const wanted = forecast[i]! > 0 ? 1 : below;
    if (wanted !== held && Math.abs(forecast[i]!) > filter * cost * Math.abs(wanted - held)) held = wanted;
    out[i - from] = held;
  }
  return out;
}

const quarter = (n: number) => Date.UTC(2020, 3 * n, 1);
function learn(coin: string): Record<string, Run> {
  const { fixed, groups, closes } = families(coin);
  const bars = candles(coin, HOUR);
  const typed = (v: number[]) => Float64Array.from(v, (x) => (Number.isFinite(x) ? x : 0));
  const target = Float64Array.from(closes, (c, i) => Math.log((closes[i + 1] ?? c) / c));
  const always = fixed.map(typed);
  const families10 = groups.map((g) => g.map(typed));
  const at = (t: number) => {
    const i = bars.findIndex((b) => b.t >= t);
    return i === -1 ? bars.length : i;
  };
  const forecast = new Float64Array(bars.length).fill(NaN);
  const cost = costOf(coin) / 10_000;
  // Positions by kind of strategy, one for each bar: decided at its close, traded at the next open.
  const plans: Record<string, Int8Array> = { long: new Int8Array(bars.length), both: new Int8Array(bars.length), free: new Int8Array(bars.length), twice: new Int8Array(bars.length) };
  const chosen: number[] = [];
  let firstTest = 0;
  const begin = Math.max(0, Math.ceil(((bars[0]!.t - START) / 86_400_000) / 91.3));
  for (let q = begin; quarter(q + 5) < bars.at(-1)!.t; q++) {
    const [from, val, test, end] = [Math.max(400, at(quarter(q))), at(quarter(q + 4)), at(quarter(q + 5)), at(quarter(q + 6))];
    const columns = [...always, ...families10.map((g) => pick(g, target, from, val - 1))];
    const forest = boost(columns, target, from, val - 1, { trees: 200, depth: 4, rate: 0.03 });
    for (let i = val; i < end; i++) forecast[i] = forest.predict(i);
    if (firstTest === 0) firstTest = test;
    const choose = (below: number, charge: number): number => {
      let [best, filter] = [-Infinity, FILTERS.at(-1)!];
      for (const f of [...FILTERS].reverse()) {
        const held = positions(forecast, val, test - 1, f, below, charge);
        const net = Array.from(held, (p, k) => p * target[val + k]! - Math.abs(p - (held[k - 1] ?? 0)) * charge);
        const sharpe = mean(net) / (std(net) || Infinity);
        if (sharpe > best) [best, filter] = [sharpe, f];
      }
      return filter;
    };
    const filter = choose(0, cost);
    chosen.push(filter);
    plans.long!.set(positions(forecast, test, end, filter, 0, cost), test);
    plans.both!.set(positions(forecast, test, end, choose(-1, cost), -1, cost), test);
    plans.free!.set(positions(forecast, test, end, 0, 0, cost), test);
    plans.twice!.set(positions(forecast, test, end, choose(0, cost * 2), 0, cost * 2), test);
  }
  const go = (name: string, k = 1): Run => follow(bars, { want: (i) => plans[name]![i - 1] }, { from: bars[firstTest]!.t + HOUR, bps: costOf(coin) * k, funding: fundingOf(coin) });
  console.log(coin, 'filters chosen', chosen.join(' '), '- hours in', (plans.long!.reduce((s, x) => s + x, 0) / (bars.length - firstTest)).toFixed(2));
  return { long: go('long'), both: go('both'), free: go('free'), twice: go('twice', 2) };
}

const file = (coin: string) => new URL(`../output/learning-${coin}.json`, import.meta.url);
const what = process.argv[2] ?? '';
if (what !== 'judge') writeFileSync(file(what), JSON.stringify(learn(what)));
else if (['BTC', 'ETH', 'SOL'].every((c) => existsSync(file(c)))) {
  const of = (coin: string): Record<string, Run> => JSON.parse(readFileSync(file(coin), 'utf8'));
  const btc = of('BTC');
  judgeIdea({
    letter: 'Y', name: 'gradient boosting on hourly prices', from: '2026-01-01', main: btc.long!, twice: btc.twice!,
    neighbours: [['long or short', btc.both!], ['ETH', of('ETH').long!], ['SOL', of('SOL').long!], ['no filter', btc.free!]],
  });
  console.log('since', new Date(Math.max(day('2021-01-01'), btc.long!.series[0]![0])).toISOString().slice(0, 10));
}
