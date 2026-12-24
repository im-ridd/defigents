import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { DayLog } from './book.ts';
import { hasHours, hourColumn, loadHours } from './hourly.ts';
import { judgeIdea } from './idea.ts';
import type { Run } from './market.ts';
import { dateOf, DAYS, loadPanel, median, sideCost, trades, window, type Coin } from './panel.ts';
import { mean, pct, type Daily } from './stats.ts';

/**
 * Second round, J: pairs of coins on hourly candles, chosen again every month as in Rigogiannis 2026.
 * `node src/run-pairs.ts scores`, then `... main|twice|leverage|fifty|fixed|without`, then `... judge`.
 */
const HOURS = DAYS * 24;
const LOOKS = [7, 15, 30, 90, 180].map((d) => d * 24);
const AHEAD = [1, 6, 24, 72, 168];
const ENTRIES = [0.8, 1, 1.5, 2, 2.5, 3];
const EXITS = [0, 0.5];
/** Months of the correlations (about 800 days) and of the choice of the parameters (730 days). */
const [ALIKE, CHOICE] = [26, 24];
const months: number[] = [];
for (let m = Date.UTC(2020, 0, 1); m < dateOf(DAYS); m = Date.UTC(new Date(m).getUTCFullYear(), new Date(m).getUTCMonth() + 1, 1)) months.push((m - dateOf(0)) / 3_600_000);
const FIRST = months.indexOf((Date.UTC(2023, 0, 1) - dateOf(0)) / 3_600_000);
const monthOf = new Uint8Array(HOURS + 200).fill(months.length - 1);
months.forEach((h, m) => monthOf.fill(m, h, months[m + 1] ?? HOURS));

const file = (name: string) => new URL(`../output/pairs/${name}.json`, import.meta.url);
const load = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));

interface Series {
  coin: Coin;
  open: Float64Array;
  close: Float64Array;
  log: Float64Array;
  /** First hour and the hour after the last. */
  from: number;
  to: number;
}
function seriesOf(coin: Coin): Series {
  const hours = loadHours(coin.symbol);
  const [open, close] = [Float64Array.from(hourColumn(hours, 'open', dateOf(0), HOURS)), Float64Array.from(hourColumn(hours, 'close', dateOf(0), HOURS))];
  const to = Math.min(HOURS, (coin.last + 1) * 24);
  let from = 0;
  while (Number.isNaN(close[from]!)) from += 1;
  // An hour without trades keeps the last price.
  for (let h = from + 1; h < to; h++) if (Number.isNaN(close[h]!)) open[h] = close[h] = close[h - 1]!;
  return { coin, open, close, log: close.map(Math.log), from, to };
}

/** The 40 coins traded the most at the start of a month, among those with a history of at least 1,000 days. */
function candidates(coins: ReadonlyMap<string, Coin>, m: number): Coin[] {
  const i = months[m]! / 24;
  return [...coins.values()]
    .filter((c) => !c.symbol.includes('#') && i - c.first >= 1000 && trades(c, i) && trades(c, i - 1))
    .map((c) => ({ c, volume: median(window(c.volume, i, 30)) }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 40)
    .map(({ c }) => c);
}

/** Sums of a pair of columns by month, for a correlation over any run of months. */
class Sums {
  readonly table = Array.from({ length: months.length }, () => new Float64Array(6));
  add(m: number, x: number, y: number): void {
    const s = this.table[m]!;
    s[0]! += 1;
    s[1]! += x;
    s[2]! += y;
    s[3]! += x * x;
    s[4]! += y * y;
    s[5]! += x * y;
  }
  correlation(from: number, to: number): number {
    const s = new Float64Array(6);
    for (let m = Math.max(0, from); m < to; m++) this.table[m]!.forEach((v, k) => (s[k]! += v));
    const [n, x, y, xx, yy, xy] = s as unknown as number[];
    return (xy! - (x! * y!) / n!) / Math.sqrt((xx! - (x! * x!) / n!) * (yy! - (y! * y!) / n!));
  }
}

interface Fit {
  alpha: Float64Array;
  beta: Float64Array;
  sigma: Float64Array;
  z: Float64Array;
}
const blank = (): Fit => ({ alpha: new Float64Array(HOURS), beta: new Float64Array(HOURS), sigma: new Float64Array(HOURS), z: new Float64Array(HOURS) });
const fits = LOOKS.map(blank);

/** Rolling regression of the log price of `a` on that of `b`, over the `n` hours that end with each one. */
function regress(a: Series, b: Series, n: number, out: Fit): void {
  out.z.fill(NaN);
  const start = Math.max(a.from, b.from);
  let [sx, sy, sxx, sxy, syy] = [0, 0, 0, 0, 0];
  for (let h = start; h < Math.min(a.to, b.to); h++) {
    const [y, x] = [a.log[h]!, b.log[h]!];
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    if (h - n >= start) {
      const [v, u] = [a.log[h - n]!, b.log[h - n]!];
      sx -= u;
      sy -= v;
      sxx -= u * u;
      sxy -= u * v;
      syy -= v * v;
    }
    if (h - start < n - 1) continue;
    const cross = sxy - (sx * sy) / n;
    const beta = cross / (sxx - (sx * sx) / n);
    const alpha = (sy - beta * sx) / n;
    const sigma = Math.sqrt(Math.max(1e-12, (syy - (sy * sy) / n - beta * cross) / n));
    out.alpha[h] = alpha;
    out.beta[h] = beta;
    out.sigma[h] = sigma;
    out.z[h] = (y - alpha - beta * x) / sigma;
  }
}

interface Score {
  a: string;
  b: string;
  /** Month → the most negative link between the distance of today and the move that follows. */
  months: Record<number, number>;
}

function scores(): void {
  const coins = loadPanel();
  const wanted = new Map<string, Set<number>>();
  const used = new Set<string>();
  let absent = 0;
  for (let m = FIRST; m < months.length; m++) {
    const group = candidates(coins, m);
    absent += group.filter((c) => !hasHours(c.symbol)).length;
    const names = group.map((c) => c.symbol).filter(hasHours).sort();
    names.forEach((a, i) => names.slice(i + 1).forEach((b) => {
      wanted.set(`${a} ${b}`, (wanted.get(`${a} ${b}`) ?? new Set()).add(m));
      used.add(a).add(b);
    }));
  }
  const series = new Map([...used].map((s) => [s, seriesOf(coins.get(s)!)]));
  const out: Score[] = [];
  for (const [key, when] of wanted) {
    const [a, b] = key.split(' ').map((s) => series.get(s)!) as [Series, Series];
    const [prices, moves] = [new Sums(), new Sums()];
    for (let h = Math.max(a.from, b.from) + 1; h < Math.min(a.to, b.to); h++) {
      prices.add(monthOf[h]!, a.log[h]!, b.log[h]!);
      moves.add(monthOf[h]!, a.log[h]! - a.log[h - 1]!, b.log[h]! - b.log[h - 1]!);
    }
    const alike = [...when].filter((m) => prices.correlation(m - ALIKE, m) > 0.9 && moves.correlation(m - ALIKE, m) > 0.5);
    if (alike.length === 0) continue;
    const best = new Map(alike.map((m) => [m, 0]));
    for (const n of LOOKS) {
      const fit = fits[0]!;
      regress(a, b, n, fit);
      for (const ahead of AHEAD) {
        const sums = new Sums();
        // Filed under the hour when the outcome is known, so that a month never sees the next one.
        for (let h = Math.max(a.from, b.from) + n; h + ahead < Math.min(a.to, b.to); h += 3) {
          sums.add(monthOf[h + ahead]!, fit.z[h]!, a.log[h + ahead]! - a.log[h]! - fit.beta[h]! * (b.log[h + ahead]! - b.log[h]!));
        }
        for (const m of alike) best.set(m, Math.min(best.get(m)!, sums.correlation(m - ALIKE, m)));
      }
    }
    out.push({ a: a.coin.symbol, b: b.coin.symbol, months: Object.fromEntries(best) });
  }
  writeFileSync(file('scores'), JSON.stringify(out));
  const perMonth = months.slice(FIRST).map((_, k) => out.filter((s) => s.months[FIRST + k] !== undefined).length);
  console.log(`${wanted.size} pairs looked at, ${out.length} alike at least once; per month from ${Math.min(...perMonth)} to ${Math.max(...perMonth)}, mean ${mean(perMonth).toFixed(0)}; places without hourly data ${absent}`);
}

interface Options {
  pairs: number;
  leverage: number;
  k?: number;
  fixed?: Rule;
  skip?: ReadonlySet<string>;
}
interface Rule {
  look: number;
  entry: number;
  exit: number;
}
const RULES: Rule[] = LOOKS.flatMap((_, look) => ENTRIES.flatMap((entry) => EXITS.map((exit) => ({ look, entry, exit }))));

interface Costs {
  a: number;
  b: number;
  fundingA: Float64Array;
  fundingB: Float64Array;
}

/**
 * One pair with one unit of capital. `rule` says what to do when flat at an hour (undefined: no entries); `seen` gets
 * the profit of every hour with a position, in shares of that capital.
 */
function follow(a: Series, b: Series, from: number, to: number, leverage: number, c: Costs, rule: (h: number) => Rule | undefined, seen: (h: number, profit: number, costs: number, funding: number, ofA: number) => void): void {
  let [side, unitsA, unitsB, lastA, lastB, since, cool] = [0, 0, 0, 0, 0, 0, 0];
  let [alpha, beta, sigma, exit] = [0, 0, 1, 0];
  let pending = 0;
  const end = Math.min(to, a.to, b.to);
  for (let h = Math.max(from, a.from, b.from); h < end; h++) {
    if (pending === 0 && side === 0) {
      const now = h < cool ? undefined : rule(h);
      if (!now) continue;
      const fit = fits[now.look]!;
      const z = fit.z[h]!;
      if (!(Math.abs(z) > now.entry) || Math.abs(z) > 10) continue;
      const slope = fit.beta[h]!;
      if (!(slope >= 0.05 && slope <= 20)) continue;
      const gain = (fit.sigma[h]! * Math.abs(z)) / (1 + slope);
      if (gain <= 1.5 * 2 * ((c.a + slope * c.b) / (1 + slope))) continue;
      [alpha, beta, sigma, exit, pending] = [fit.alpha[h]!, slope, fit.sigma[h]!, now.exit, z > 0 ? -1 : 1];
      continue;
    }
    let [profit, costs, funding, ofA] = [0, 0, 0, 0];
    if (pending !== 0) {
      const [openA, openB] = [a.open[h]!, b.open[h]!];
      if (side === 0) {
        side = pending;
        unitsA = (side * leverage) / (1 + beta) / openA;
        unitsB = (-side * leverage * beta) / (1 + beta) / openB;
        since = 0;
      } else {
        ofA = unitsA * (openA - lastA);
        profit = ofA + unitsB * (openB - lastB);
        side = 0;
      }
      costs = Math.abs(unitsA) * openA * c.a + Math.abs(unitsB) * openB * c.b;
      profit -= costs;
      [lastA, lastB, pending] = [openA, openB, 0];
    }
    if (side !== 0) {
      const day = Math.floor(h / 24);
      funding = unitsA * lastA * c.fundingA[day]! + unitsB * lastB * c.fundingB[day]!;
      const moveA = unitsA * (a.close[h]! - lastA);
      ofA += moveA;
      profit += moveA + unitsB * (b.close[h]! - lastB) - funding;
      [lastA, lastB] = [a.close[h]!, b.close[h]!];
      since += profit;
      const z = (a.log[h]! - alpha - beta * b.log[h]!) / sigma;
      if (since <= -0.2) [pending, cool] = [1, h + 120];
      else if (side > 0 ? z >= -exit : z <= exit) pending = 1;
      if (h === end - 1) {
        const leaving = Math.abs(unitsA) * lastA * c.a + Math.abs(unitsB) * lastB * c.b;
        [costs, profit] = [costs + leaving, profit - leaving];
      }
    }
    seen(h, profit, costs, funding, ofA);
  }
}

function trade(o: Options): Run & { byCoin: Record<string, number>; opened: number } {
  const all: Score[] = load('scores');
  const kept = all.filter((s) => !o.skip?.has(s.a) && !o.skip?.has(s.b));
  const chosen = new Map<string, { score: Score; when: number[] }>();
  for (let m = FIRST; m < months.length; m++) {
    const best = kept.filter((s) => s.months[m] !== undefined).sort((x, y) => x.months[m]! - y.months[m]!).slice(0, o.pairs);
    for (const score of best) {
      const key = `${score.a} ${score.b}`;
      const known = chosen.get(key) ?? { score, when: [] };
      known.when.push(m);
      chosen.set(key, known);
    }
  }
  const coins = loadPanel();
  const series = new Map([...new Set([...chosen.values()].flatMap(({ score }) => [score.a, score.b]))].map((s) => [s, seriesOf(coins.get(s)!)]));
  const hourly = new Map([...series.keys()].map((s) => [s, coins.get(s)!.funding.map((r) => (r || 0) / 24)]));
  const logs = Array.from({ length: DAYS }, () => ({ profit: 0, orders: 0, costs: 0, funding: 0 }));
  const byCoin: Record<string, number> = {};
  let opened = 0;
  for (const { score, when } of chosen.values()) {
    const [a, b] = [series.get(score.a)!, series.get(score.b)!];
    LOOKS.forEach((n, k) => regress(a, b, n, fits[k]!));
    const costs: Costs = { a: (sideCost(score.a) * (o.k ?? 1)) / 10_000, b: (sideCost(score.b) * (o.k ?? 1)) / 10_000, fundingA: hourly.get(score.a)!, fundingB: hourly.get(score.b)! };
    const rules = new Map<number, Rule>();
    if (o.fixed) when.forEach((m) => rules.set(m, o.fixed!));
    else {
      const past = RULES.map((rule) => {
        const table = Array.from({ length: months.length }, () => [0, 0, 0]);
        follow(a, b, months[Math.max(0, when[0]! - CHOICE)]!, months[when.at(-1)!]!, o.leverage, costs, () => rule, (h, profit, cost) => {
          const row = table[monthOf[h]!]!;
          row[0]! += profit;
          row[1]! += profit * profit;
          if (cost > 0) row[2]! += 0.5;
        });
        return { rule, table };
      });
      for (const m of when) {
        let best = -Infinity;
        const hours = months[m]! - months[m - CHOICE]!;
        for (const { rule, table } of past) {
          let [sum, squares, trips] = [0, 0, 0];
          for (let k = m - CHOICE; k < m; k++) [sum, squares, trips] = [sum + table[k]![0]!, squares + table[k]![1]!, trips + table[k]![2]!];
          const sharpe = sum / hours / Math.sqrt(squares / hours - (sum / hours) ** 2);
          if (trips >= 5 && sharpe > best) [best] = [sharpe, rules.set(m, rule)];
        }
      }
    }
    follow(a, b, months[FIRST]!, HOURS, o.leverage, costs, (h) => rules.get(monthOf[h]!), (h, profit, cost, funding, ofA) => {
      const log = logs[Math.floor(h / 24)]!;
      log.profit += profit / o.pairs;
      log.costs += cost / o.pairs;
      log.funding += funding / o.pairs;
      if (cost > 0) [log.orders, opened] = [log.orders + 2, opened + 0.5];
      byCoin[score.a] = (byCoin[score.a] ?? 0) + ofA;
      byCoin[score.b] = (byCoin[score.b] ?? 0) + profit + cost + funding - ofA;
    });
  }
  // Every pair gets its part of the capital of the start of the month.
  const out: Daily = [];
  const days: DayLog[] = [];
  let [equity, start] = [1, 1];
  for (let i = months[FIRST]! / 24; i < DAYS; i++) {
    if (new Date(dateOf(i)).getUTCDate() === 1) start = equity;
    const log = logs[i]!;
    const next = equity + start * log.profit;
    out.push([dateOf(i), next / equity - 1]);
    days.push({ t: dateOf(i), orders: log.orders, costs: log.costs, funding: log.funding });
    equity = next;
  }
  return { series: out, days, byCoin, opened };
}

const BASE: Options = { pairs: 100, leverage: 2 };
const best = () => new Set(Object.entries(load('main').byCoin as Record<string, number>).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([s]) => s));
const VARIANTS: Record<string, () => Options> = {
  main: () => BASE,
  twice: () => ({ ...BASE, k: 2 }),
  leverage: () => ({ ...BASE, leverage: 1 }),
  fifty: () => ({ ...BASE, pairs: 50 }),
  fixed: () => ({ ...BASE, fixed: { look: 2, entry: 2, exit: 0 } }),
  without: () => ({ ...BASE, skip: best() }),
};
const what = process.argv[2] ?? '';
if (what === 'scores') scores();
else if (what === 'judge') {
  const of = (name: string): Run => load(name);
  judgeIdea({
    letter: 'J', name: 'pairs of coins', from: '2023-01-01', main: of('main'), twice: of('twice'),
    neighbours: [['leverage 1', of('leverage')], ['50 pairs', of('fifty')], ['fixed parameters', of('fixed')]], without: load('without').series,
  });
  console.log(`positions opened ${load('main').opened.toFixed(0)}; best coins ${[...best()].join(', ')}`);
} else if (VARIANTS[what] && !existsSync(file(what))) {
  const r = trade(VARIANTS[what]!());
  writeFileSync(file(what), JSON.stringify(r));
  console.log(what, 'opened', r.opened.toFixed(0), 'end', pct(r.series.reduce((v, [, x]) => v * (1 + x), 1) - 1), 'days', r.series.length, 'costs', pct(r.days.reduce((s, d) => s + d.costs, 0)), 'funding', pct(r.days.reduce((s, d) => s + d.funding, 0)));
}
