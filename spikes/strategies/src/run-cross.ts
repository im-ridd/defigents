import { carry, MAIN, type CarryOptions } from './carry.ts';
import { judgeIdea, type Idea } from './idea.ts';
import type { Run } from './market.ts';
import { DAYS, indexOf, loadPanel, median, trades, window, type Coin } from './panel.ts';
import { std } from './stats.ts';

/**
 * Second round, the ideas that rank the coins against each other: `node src/run-cross.ts G|K|Z`.
 * G momentum of three weeks, K slow reversal of nine weeks, Z the signals proposed by an LLM.
 */
const coins = loadPanel();
const change = (days: number) => (coin: Coin, i: number) => coin.close[i - 1]! / (coin.close[i - 1 - days] ?? NaN) - 1;
const opposite = (score: NonNullable<CarryOptions['score']>) => (coin: Coin, i: number) => -score(coin, i);

function run(o: CarryOptions): Run {
  const r = carry(coins, o);
  return { series: r.series, days: r.book.days };
}

function judge(letter: string, name: string, from: string, main: CarryOptions, neighbours: [string, CarryOptions][]): void {
  const { byCoin } = carry(coins, { ...main, countFrom: indexOf(from) });
  const best = [...byCoin].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => s);
  console.log('best coins after the source:', best.join(', '));
  const idea: Idea = {
    letter, name, from, main: run(main), twice: run({ ...main, costs: 2 }), neighbours: neighbours.map(([n, o]) => [n, run(o)]),
    without: run({ ...main, skip: new Set(best) }).series,
  };
  judgeIdea(idea);
}

/** The signal of BATP 2026: three pairs of moving averages, each on its own scale, on eight coins. */
function batp(): CarryOptions {
  const signal = new Map<string, Float64Array>();
  const blend = (v: Float64Array, first: number, n: number) => {
    const out = new Float64Array(DAYS).fill(NaN);
    for (let i = first; i < DAYS; i++) out[i] = i === first ? v[i]! : out[i - 1]! + (v[i]! - out[i - 1]!) / n;
    return out;
  };
  const scaled = (v: Float64Array, first: number) => {
    const out = new Float64Array(DAYS).fill(NaN);
    for (let i = first + 30; i < DAYS; i++) out[i] = v[i]! / (std([...v.subarray(i - 29, i + 1)]) || NaN);
    return out;
  };
  for (const name of ['BTC', 'ETH', 'LTC', 'XRP', 'BNB', 'ADA', 'DOGE', 'SOL']) {
    const coin = coins.get(`${name}USDT`)!;
    const parts = [[8, 24], [16, 48], [32, 96]].map(([short, long]) => {
      const [a, b] = [blend(coin.close, coin.first, short!), blend(coin.close, coin.first, long!)];
      const raw = scaled(a.map((x, i) => x - b[i]!), coin.first);
      return blend(raw, coin.first + 30, long!).map(Math.tanh);
    });
    const mixed = parts[0]!.map((_, i) => parts.reduce((s, p) => s + p[i]!, 0) / 3);
    const last = scaled(mixed, coin.first + 30);
    for (let i = coin.first; i < Math.min(DAYS, coin.first + 222); i++) last[i] = NaN;
    signal.set(coin.symbol, last);
  }
  return { ...MAIN, every: 1, share: 3 / 8, universe: 8, least: 8, equalWeights: true, score: (coin, i) => -(signal.get(coin.symbol)?.[i - 1] ?? NaN) };
}

/** Ranks of the day among the coins old and traded enough; what is ranked low is bought. */
function ranks(parts: readonly ((coin: Coin, i: number) => number)[]): CarryOptions {
  const days = new Map<number, Map<string, number>>();
  const of = (i: number) => {
    const known = days.get(i);
    if (known) return known;
    const there = [...coins.values()].filter((c) => i - c.first >= 180 && trades(c, i) && trades(c, i - 1) && median(window(c.volume, i, 30)) >= MAIN.minVolume);
    const out = new Map(there.map((c) => [c.symbol, 0]));
    for (const part of parts) {
      [...there].map((c) => [c.symbol, part(c, i)] as const).sort((a, b) => a[1] - b[1]).forEach(([s], k) => out.set(s, out.get(s)! + k / there.length));
    }
    days.set(i, out);
    return out;
  };
  return { ...MAIN, universe: 1000, minAge: 180, share: 1 / 5, equalWeights: true, score: (coin, i) => of(i).get(coin.symbol) ?? NaN };
}
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const volume = (coin: Coin, i: number) => mean(window(coin.volume, i, 20));
const wide = (coin: Coin, i: number) => {
  let sum = 0;
  for (let k = i - 20; k < i; k++) sum += (coin.high[k]! - coin.low[k]!) / coin.close[k]!;
  return -sum / 20;
};
const calm = (coin: Coin, i: number) => std(Array.from({ length: 20 }, (_, k) => Math.log(coin.close[i - 1 - k]! / coin.close[i - 2 - k]!)));

const momentum = (days: number): CarryOptions => ({ ...MAIN, score: opposite(change(days)) });
const reversal = (days: number): CarryOptions => ({ ...MAIN, minAge: days + 2, score: change(days) });
const ideas: Record<string, () => void> = {
  G: () => judge('G', 'momentum between coins', '2023-01-01', momentum(21), [
    ['14 days', momentum(14)], ['28 days', momentum(28)], ['equal weights', { ...momentum(21), equalWeights: true }],
    ['fifths', { ...momentum(21), share: 1 / 5 }], ['BATP, eight coins', batp()],
  ]),
  K: () => judge('K', 'slow reversal between coins', '2023-01-01', reversal(63), [
    ['56 days', reversal(56)], ['70 days', reversal(70)], ['every 28 days', { ...reversal(63), every: 28 }], ['equal weights', { ...reversal(63), equalWeights: true }],
  ]),
  Z: () => judge('Z', 'signals proposed by an LLM', '2026-01-01', ranks([volume, wide]), [
    ['every day', { ...ranks([volume, wide]), every: 1 }], ['volume alone', ranks([volume])], ['range alone', ranks([wide])], ['low volume, low volatility', ranks([volume, calm])],
  ]),
};
ideas[process.argv[2] ?? '']!();
