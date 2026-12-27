import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { MarketCandle, PerpBook } from '../../../packages/core/src/index.ts';
import type * as Rules from '../../../packages/strategies/src/index.ts';
import { eightBots } from './bench.ts';
import type { Coin } from './panel.ts';
import { hyperliquidPanel } from './run-hyperliquid.ts';
import { fiveMinutes, HOUR, hourlyFunding, resample } from './candles.ts';
import { dateOf, DAYS, loadPanel, median, sideCost, trades as tradesOn, window } from './panel.ts';
import { btcPhases } from './report.ts';
import { byRegime, byYear, correlation, day, DAY, figures, line, mean, pct, tStat, std, type Daily } from './stats.ts';

/**
 * Ichimoku with every condition together, asked by the user on 2026-12-26. Rules written before the first result:
 * - standard numbers 9, 26, 52, cloud moved 26 candles; no other number is tried;
 * - long at the next open on the first candle where ALL hold: (1) close above the cloud, (2) Tenkan above Kijun,
 *   (3) close above the high of 26 candles before (Chikou free), (4) the cloud ahead is rising (A above B),
 *   (5) close above the Kijun. Short: the mirror. A new entry needs the alignment to break and form again;
 * - main exit: trailing stop at 3 ATR(14) from the best price, hit inside the candle. Neighbours: 2 ATR, 5 ATR, close
 *   beyond the Kijun, longs only, and the same with the cross of the last 5 candles required;
 * - many charts: the 50 most traded perps of each day (delisted ones included), at most 10 positions, 1% of the
 *   capital at risk on each, at most 20% of the capital in one;
 * - costs: 13 basis points in and out on BTC and ETH, 17 on the others, funding paid on what the position is worth
 *   that day (corrected on 2026-12-27: it was on what it cost, too kind to the longs that rose a lot); stocks 10 and no borrow cost;
 * - placebo: the same exits from random days of the same market, year and side. It says what the conditions add.
 * Usage: `node src/run-ichimoku.ts coins | majors | stocks`, or `closer years | neighbours | placebo | hyperliquid`, or `trial`, or `lab`.
 */
interface Bars { name: string; t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; /** Paid by a long over the candle. */ f: number[]; side: number }
interface Trade { m: number; from: number; to: number; dir: 1 | -1; entry: number; exit: number; risk: number; net: number; best: number }
type Exit = { atr: number } | 'kijun';
interface Options { exit: Exit; shorts: boolean; cross: boolean }
const MAIN: Options = { exit: { atr: 3 }, shorts: true, cross: false };

const middle = (b: Bars, n: number) => b.c.map((_, i) => {
  if (i < n - 1) return NaN;
  let [top, low] = [-Infinity, Infinity];
  for (let k = i - n + 1; k <= i; k++) { top = Math.max(top, b.h[k]!); low = Math.min(low, b.l[k]!); }
  return (top + low) / 2;
});

function study(b: Bars) {
  const [tenkan, kijun, slow] = [middle(b, 9), middle(b, 26), middle(b, 52)];
  const a = tenkan.map((x, i) => (x + kijun[i]!) / 2);
  const atr: number[] = [];
  b.c.forEach((_, i) => {
    const range = i === 0 ? b.h[i]! - b.l[i]! : Math.max(b.h[i]!, b.c[i - 1]!) - Math.min(b.l[i]!, b.c[i - 1]!);
    atr.push(i === 0 ? range : atr[i - 1]! + (range - atr[i - 1]!) / Math.min(14, i + 1));
  });
  const aligned = b.c.map((c, i): number => {
    if (i < 78) return 0;
    const [x, y] = [a[i - 26]!, slow[i - 26]!];
    if (c > Math.max(x, y) && tenkan[i]! > kijun[i]! && c > b.h[i - 26]! && a[i]! > slow[i]! && c > kijun[i]!) return 1;
    if (c < Math.min(x, y) && tenkan[i]! < kijun[i]! && c < b.l[i - 26]! && a[i]! < slow[i]! && c < kijun[i]!) return -1;
    return 0;
  });
  const crossed = (i: number, dir: number) => [1, 2, 3, 4, 5].some((k) => (tenkan[i - k]! - kijun[i - k]!) * dir <= 0);
  return { kijun, atr, aligned, crossed };
}
type Study = ReturnType<typeof study>;

/** One position opened at the open of candle `i`, closed by its exit. */
function hold(b: Bars, s: Study, m: number, i: number, dir: 1 | -1, exit: Exit, costs = 1): Trade {
  const entry = b.o[i]!;
  const wide = (exit === 'kijun' ? 3 : exit.atr) * s.atr[i - 1]!;
  let [stop, extreme, paid, best] = [entry - dir * wide, entry, 0, 0];
  const done = (k: number, price: number): Trade => ({ m, from: i, to: k, dir, entry, exit: price, risk: wide / entry, best, net: dir * (price / entry - 1) - paid - (2 * b.side * costs) / 1e4 });
  for (let k = i; k < b.c.length; k++) {
    paid += dir * (b.f[k] || 0);
    const against = dir === 1 ? b.l[k]! : b.h[k]!;
    if (exit !== 'kijun' && (stop - against) * dir >= 0) return done(k, dir === 1 ? Math.min(b.o[k]!, stop) : Math.max(b.o[k]!, stop));
    const far = dir === 1 ? b.h[k]! : b.l[k]!;
    extreme = dir === 1 ? Math.max(extreme, far) : Math.min(extreme, far);
    best = Math.max(best, dir * (extreme / entry - 1));
    if (exit !== 'kijun') stop = dir === 1 ? Math.max(stop, extreme - wide) : Math.min(stop, extreme + wide);
    else if ((b.c[k]! - s.kijun[k]!) * dir < 0 && k + 1 < b.c.length) return done(k + 1, b.o[k + 1]!);
  }
  return done(b.c.length - 1, b.c.at(-1)!);
}

function run(b: Bars, s: Study, m: number, o: Options, allowed: (i: number) => boolean, costs = 1): Trade[] {
  const out: Trade[] = [];
  let busy = -1;
  for (let i = 79; i < b.c.length - 1; i++) {
    const dir = s.aligned[i]!;
    if (dir === 0 || s.aligned[i - 1] === dir || i < busy || (dir === -1 && !o.shorts) || !allowed(i) || (o.cross && !s.crossed(i, dir))) continue;
    const t = hold(b, s, m, i + 1, dir as 1 | -1, o.exit, costs);
    out.push(t);
    busy = t.to;
  }
  return out;
}

const yearAt = (b: Bars, i: number) => new Date(b.t[i]!).getUTCFullYear();
let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
/** The average of the same number of trades from random days of the same market, year and side; 200 draws. */
function placebo(bars: Bars[], studies: Study[], list: Trade[], exit: Exit, allowed: (m: number, i: number) => boolean) {
  const cache = new Map<string, number>();
  const pools = list.map((t) => {
    const b = bars[t.m]!; const year = yearAt(b, t.from); const pool: number[] = [];
    for (let i = Math.max(80, t.from - 400 * (DAY / (b.t[1]! - b.t[0]!))); i < b.c.length - 1; i++) { const y = yearAt(b, i); if (y > year) break; if (y === year && allowed(t.m, i - 1)) pool.push(i); }
    return pool;
  });
  const [nets, wins]: [number[], number[]] = [[], []];
  for (let d = 0; d < 200; d++) {
    const r = list.map((t, k) => {
      const i = pools[k]!.length === 0 ? t.from : pools[k]![Math.floor(random() * pools[k]!.length)]!;
      const key = `${t.m}/${i}/${t.dir}`;
      if (!cache.has(key)) cache.set(key, hold(bars[t.m]!, studies[t.m]!, t.m, i, t.dir, exit).net);
      return cache.get(key)!;
    });
    nets.push(mean(r)); wins.push(r.filter((x) => x > 0).length / r.length);
  }
  const own = mean(list.map((t) => t.net));
  return `random days: average ${pct(mean(nets), 2)}, won ${pct(mean(wins), 0)}; the conditions do better than ${((nets.filter((x) => own > x).length / nets.length) * 100).toFixed(0)}% of the draws`;
}

function sum(name: string, list: Trade[], hours = 24): string {
  const [up, down] = [list.filter((t) => t.net > 0), list.filter((t) => t.net <= 0)];
  return `${name.padEnd(26)} trades ${String(list.length).padStart(5)}  won ${pct(up.length / list.length, 0)}  average ${pct(mean(list.map((t) => t.net)), 2)}  win ${pct(mean(up.map((t) => t.net)), 1)}  loss ${pct(mean(down.map((t) => t.net)), 1)}  median days ${((median(list.map((t) => t.to - t.from + 1)) * hours) / 24).toFixed(1)}  went over +1% at some point ${pct(list.filter((t) => t.best > 0.01).length / list.length, 0)}`;
}

/** At most ten positions at once, sized on their stop. Every market shares the same clock (`at`). */
function portfolio(bars: Bars[], list: Trade[], clock: number[], costs: number, volume: (m: number, t: number) => number, skip = new Set<number>()): { series: Daily; byMarket: Map<number, number> } {
  const starts = new Map<number, Trade[]>();
  for (const t of list) if (!skip.has(t.m)) { const at = bars[t.m]!.t[t.from]!; starts.set(at, [...(starts.get(at) ?? []), t]); }
  let equity = 1; const open = new Map<Trade, { size: number; last: number; k: number }>(); const series: Daily = []; const byMarket = new Map<number, number>();
  for (const now of clock) {
    const before = equity; let gain = 0;
    const add = (t: Trade, x: number) => { gain += x; byMarket.set(t.m, (byMarket.get(t.m) ?? 0) + x / before); };
    for (const t of (starts.get(now) ?? []).sort((x, y) => volume(y.m, now) - volume(x.m, now))) {
      if (open.size >= 10) break;
      const size = Math.min(0.01 / t.risk, 0.2) * before;
      open.set(t, { size, last: t.entry, k: t.from });
      add(t, (-size * bars[t.m]!.side * costs) / 1e4);
    }
    for (const [t, p] of open) {
      const b = bars[t.m]!;
      if (b.t[p.k] !== now) continue;
      const price = p.k === t.to ? t.exit : b.c[p.k]!;
      add(t, p.size * ((t.dir * (price - p.last)) / t.entry - (t.dir * (b.f[p.k] || 0) * b.o[p.k]!) / t.entry));
      p.last = price;
      if (p.k === t.to) { add(t, (-p.size * b.side * costs) / 1e4); open.delete(t); }
      p.k += 1;
    }
    equity += gain;
    series.push([now, gain / before]);
  }
  return { series, byMarket };
}

const VARIANTS: [string, Options][] = [
  ['trailing 2 ATR', { ...MAIN, exit: { atr: 2 } }], ['trailing 5 ATR', { ...MAIN, exit: { atr: 5 } }],
  ['close beyond Kijun', { ...MAIN, exit: 'kijun' }], ['longs only', { ...MAIN, shorts: false }], ['fresh cross', { ...MAIN, cross: true }],
];

function many(bars: Bars[], allowed: (m: number, i: number) => boolean, volume: (m: number, t: number) => number, deposit: number, crypto: boolean) {
  const studies = bars.map(study);
  const clock = [...new Set(bars.flatMap((b) => b.t))].sort((a, b) => a - b);
  const all = (o: Options) => bars.flatMap((b, m) => run(b, studies[m]!, m, o, (i) => allowed(m, i)));
  const list = all(MAIN);
  const from = Math.min(...list.map((t) => bars[t.m]!.t[t.from]!));
  const days = clock.filter((t) => t >= from);
  const main = portfolio(bars, list, days, 1, volume);
  const scale = crypto ? 365 : 252; // `figures` counts 365 days a year
  const annual = (s: Daily) => (1 + figures(s).total) ** (scale / s.length) - 1;
  console.log(new Date(from).toISOString().slice(0, 10), 'markets', bars.length);
  console.log(sum('all', list)); console.log(sum('longs', list.filter((t) => t.dir === 1))); console.log(sum('shorts', list.filter((t) => t.dir === -1)));
  console.log(placebo(bars, studies, list, MAIN.exit, allowed));
  console.log('longs,', placebo(bars, studies, list.filter((t) => t.dir === 1), MAIN.exit, allowed));
  console.log(`portfolio: ${pct(annual(main.series))} a year, deepest fall ${pct(-figures(main.series).drawdown)}, t ${tStat(main.series).toFixed(2)}, double costs ${pct(annual(portfolio(bars, list, days, 2, volume).series))}`);
  console.log('years', [...byYear(main.series)].map(([y, f]) => `${y} ${pct(f.total)}`).join('  '));
  for (const [name, o] of VARIANTS) { const l = all(o); const p = portfolio(bars, l, days, 1, volume).series; console.log(sum(name, l), `| portfolio ${pct(annual(p))}, fall ${pct(-figures(p).drawdown)}`); }
  const best = [...main.byMarket].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => m);
  console.log('without the best three', best.map((m) => bars[m]!.name).join(' '), pct(annual(portfolio(bars, list, days, 1, volume, new Set(best)).series)), '| deposit', pct(deposit));
  if (!crypto) return;
  console.log('correlation with the eight bots', correlation(main.series, eightBots()).toFixed(2));
  console.log('phases a year', Object.entries(byRegime(main.series, btcPhases())).map(([p, f]) => `${p} ${pct(f.annual)}`).join('  '));
}

function market(source: Map<string, Coin> = loadPanel()) {
  const panel = [...source.values()];
  const bars = panel.map((c): Bars => {
    const b: Bars = { name: c.symbol, t: [], o: [], h: [], l: [], c: [], f: [], side: sideCost(c.symbol.endsWith('USDT') || c.symbol.includes('#') ? c.symbol : `${c.symbol}USDT`) };
    for (let i = c.first; i <= c.last; i++) if (tradesOn(c, i)) { b.t.push(dateOf(i)); b.o.push(c.open[i]!); b.h.push(c.high[i]!); b.l.push(c.low[i]!); b.c.push(c.close[i]!); b.f.push(c.funding[i]!); }
    return b;
  });
  const at = (t: number) => Math.round((t - dateOf(0)) / DAY);
  const volumes = panel.map((c) => { const out = new Float64Array(DAYS + 1); for (let i = Math.max(1, c.first); i <= DAYS; i++) if (i <= c.last + 1) out[i] = median(window(c.volume, i, 30)); return out; });
  const sorted = Array.from({ length: DAYS + 1 }, (_, i) => volumes.map((v) => v[i]!).sort((a, b) => b - a).slice(0, 100));
  return { bars, volumes, at, cut: (n: number) => sorted.map((v) => v[n - 1]!) };
}

function coins() {
  const { bars, volumes, at, cut } = market();
  const top = cut(50);
  many(bars, (m, i) => { const d = at(bars[m]!.t[i]!); return volumes[m]![d]! > 0 && volumes[m]![d]! >= top[d]!; }, (m, t) => volumes[m]![at(t)]!, 0.052, true);
}

function majors() {
  for (const coin of ['BTC', 'ETH', 'SOL']) {
    const raw = fiveMinutes(coin); const funding = hourlyFunding(coin);
    for (const hours of [24, 4, 1]) {
      const candles = resample(raw, hours * HOUR);
      const b: Bars = { name: coin, t: candles.map((x) => x.t), o: candles.map((x) => x.o), h: candles.map((x) => x.h), l: candles.map((x) => x.l), c: candles.map((x) => x.c), side: sideCost(`${coin}USDT`),
        f: candles.map((x) => { let s = 0; for (let k = 0; k < hours; k++) s += funding.get(x.t + k * HOUR) ?? 0; return s; }) };
      const s = study(b); const list = run(b, s, 0, MAIN, () => true);
      console.log(sum(`${coin} ${hours}h`, list, hours));
      console.log('   ', placebo([b], [s], list, MAIN.exit, () => true));
      const years = new Map<number, number>(); for (const t of list) years.set(yearAt(b, t.from), (years.get(yearAt(b, t.from)) ?? 0) + t.net);
      console.log('    sum of the trades by year', [...years].map(([y, x]) => `${y} ${pct(x, 0)}`).join('  '));
    }
  }
}

/** The thirty stocks of the Dow Jones on 1 January 2010, so that the choice does not know who did well later (today's tickers). */
const DOW_2010 = 'MMM AA AXP T BAC BA CAT CVX CSCO KO DD XOM GE HPQ HD INTC IBM JNJ JPM MDLZ MCD MRK MSFT PFE PG TRV RTX VZ WMT DIS'.split(' ');
async function stocks() {
  const dir = new URL('../output/stocks/', import.meta.url); mkdirSync(dir, { recursive: true });
  const bars = await Promise.all(DOW_2010.map(async (name): Promise<Bars> => {
    const file = new URL(`${name}.json`, dir);
    if (!existsSync(file)) {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${name}?period1=${day('2009-06-01') / 1000}&period2=${day('2026-12-24') / 1000}&interval=1d&events=div%2Csplit`;
      const answer = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20_000) });
      if (!answer.ok) throw new Error(`${name} ${answer.status}`);
      writeFileSync(file, await answer.text());
    }
    const r = JSON.parse(readFileSync(file, 'utf8')).chart.result[0]; const q = r.indicators.quote[0]; const adjusted = r.indicators.adjclose[0].adjclose;
    const b: Bars = { name, t: [], o: [], h: [], l: [], c: [], f: [], side: 5 };
    r.timestamp.forEach((t: number, i: number) => {
      if (!(q.close[i] > 0 && q.open[i] > 0 && adjusted[i] > 0)) return;
      const k = adjusted[i] / q.close[i];
      b.t.push(Math.floor((t * 1000) / DAY) * DAY); b.o.push(q.open[i] * k); b.h.push(Math.max(q.high[i], q.open[i], q.close[i]) * k); b.l.push(Math.min(q.low[i], q.open[i], q.close[i]) * k); b.c.push(q.close[i] * k); b.f.push(0);
    });
    return b;
  }));
  many(bars, (m, i) => bars[m]!.t[i]! >= day('2010-01-01'), () => 0, 0.02, false);
  const start = bars.map((b) => b.c.at(-1)! / b.c[b.t.findIndex((t) => t >= day('2010-01-01'))]!);
  console.log('just holding the thirty, equal parts:', pct(mean(start) ** (1 / 16.98) - 1), 'a year');
}

/** Decided after the first results: the only version that stood out (exit beyond the Kijun, on coins), looked at closely. */
function closer(part: string) {
  const { bars, volumes, at, cut } = market(part === 'hyperliquid' ? hyperliquidPanel() : loadPanel());
  const volume = (m: number, t: number) => volumes[m]![at(t)]!;
  const studies = bars.map(study);
  const allowed = (top: Float64Array | number[]) => (m: number, i: number) => { const d = at(bars[m]!.t[i]!); return volumes[m]![d]! > 0 && volumes[m]![d]! >= top[d]!; };
  const lists = (o: Options, top = cut(50)) => bars.flatMap((b, m) => run(b, studies[m]!, m, o, (i) => allowed(top)(m, i)));
  const O: Options = { ...MAIN, exit: 'kijun' };
  const cut50 = cut(50);
  const clock = [...new Set(bars.flatMap((b) => b.t))].sort((a, b) => a - b).filter((t) => t >= day('2020-03-23'));
  const show = (name: string, l: Trade[], costs = 1, v = volume, skip?: Set<number>) => { const p = portfolio(bars, l, clock, costs, v, skip); console.log(line(name, p.series)); return p; };
  if (part === 'hyperliquid') {
    // Its candles start in 2023; the first year of trading has few coins, so 2024 on is what counts.
    for (const [name, o] of [['Hyperliquid', O], ['fresh cross', { ...O, cross: true }], ['trailing 3 ATR', MAIN]] as [string, Options][]) {
      const l = lists(o, cut(30)).filter((t) => bars[t.m]!.t[t.from]! >= day('2024-01-01'));
      const p = portfolio(bars, l, clock.filter((t) => t >= day('2024-01-01')), 1, volume);
      console.log(line(name, p.series), [...byYear(p.series)].map(([y, f]) => `${y} ${pct(f.total)}`).join('  ')); console.log(sum(name, l));
      if (name !== 'Hyperliquid') continue;
      for (const n of [3, 10]) { const best = [...p.byMarket].sort((a, b) => b[1] - a[1]).slice(0, n).map(([m]) => m); console.log(line(`without the best ${n}`, portfolio(bars, l, clock.filter((t) => t >= day('2024-01-01')), 1, volume, new Set(best)).series)); }
      for (const dir of [1, -1]) console.log(line(dir === 1 ? 'longs' : 'shorts', portfolio(bars, l.filter((t) => t.dir === dir), clock.filter((t) => t >= day('2024-01-01')), 1, volume).series));
      console.log(line('double costs', portfolio(bars, l, clock.filter((t) => t >= day('2024-01-01')), 2, volume).series));
      console.log(placebo(bars, studies, l, 'kijun', allowed(cut(30))));
    }
  } else if (part === 'years') {
    const l = lists(O); const p = show('main', l);
    console.log('years', [...byYear(p.series)].map(([y, f]) => `${y} ${pct(f.total)} (${pct(-f.drawdown)})`).join('  '));
    console.log('phases', Object.entries(byRegime(p.series, btcPhases())).map(([q, f]) => `${q} ${pct(f.annual)}`).join('  '), 'correlation', correlation(p.series, eightBots()).toFixed(2));
    show('costs x2', l, 2);
    for (const n of [3, 10]) { const best = [...p.byMarket].sort((a, b) => b[1] - a[1]).slice(0, n).map(([m]) => m); show(`without the best ${n}`, l, 1, volume, new Set(best)); }
    for (let k = 0; k < 8; k++) show(`which ten: by chance ${k}`, l, 1, (m, t) => Math.sin(m * 91.7 + (t / DAY) * 13.3 + k * 7.1));
    show('longs', l.filter((t) => t.dir === 1)); show('shorts', l.filter((t) => t.dir === -1));
  } else if (part === 'neighbours') {
    for (const n of [20, 30, 100]) show(`${n} coins`, lists(O, cut(n)));
    show('fresh cross', lists({ ...O, cross: true }));
    // The same exit and sizes, but entering on a plain new 26-day high or low: no Ichimoku in the entry.
    const plain = bars.flatMap((b, m) => { const s = studies[m]!; const a = b.c.map((c, i) => { if (i < 78) return 0; const w = [Math.max(...b.h.slice(i - 26, i)), Math.min(...b.l.slice(i - 26, i))]; return c > w[0]! ? 1 : c < w[1]! ? -1 : 0; }); return run(b, { ...s, aligned: a }, m, O, (i) => allowed(cut50)(m, i)); });
    show('plain 26-day break', plain); console.log(sum('plain', plain));
  } else console.log(placebo(bars, studies, lists(O), 'kijun', allowed(cut(50))));
}

/**
 * The trial as the Lab would run it (Agents 10): one day at a time on Hyperliquid's 30 most traded coins, 1,000 USDC, no
 * order under 10. A safety stop on the exchange is tried because real money needs one; it is not there to earn more.
 */
const tradeText = (coin: string, dir: number, from: number, to: number, why: string) => `${new Date(from).toISOString().slice(0, 10)} ${coin} ${dir === 1 ? 'long' : 'short'} until ${new Date(to).toISOString().slice(0, 10)} ${why}`;
function simulator() {
  const { bars, volumes, at, cut } = market(hyperliquidPanel());
  const studies = bars.map(study);
  const start = day('2024-01-01');
  const clock = [...new Set(bars.flatMap((b) => b.t))].sort((a, b) => a - b).filter((t) => t >= start);
  const where = bars.map((b) => new Map(b.t.map((t, i) => [t, i])));
  interface Held { m: number; dir: number; size: number; entry: number; last: number; stop: number; from: number }
  const play = (top: number, safety: number, costs = 1, slots = 10) => {
    const limit = cut(top);
    let equity = 1000; let held: Held[] = []; let [opened, stopped, small, full, worst] = [0, 0, 0, 0, 0];
    const series: Daily = []; const log: string[] = []; const counts: number[] = []; const gross: number[] = []; const net: number[] = []; const sizes: number[] = [];
    for (const now of clock) {
      const before = equity;
      const fee = (m: number, usd: number) => { equity -= (usd * bars[m]!.side * costs) / 1e4; };
      const close = (p: Held, price: number, why: string) => { log.push(tradeText(bars[p.m]!.name, p.dir, p.from, now, why)); equity += (p.size * p.dir * (price - p.last)) / p.entry; fee(p.m, (p.size * price) / p.entry); worst = Math.min(worst, (p.size * p.dir * (price - p.entry)) / p.entry / before); held = held.filter((x) => x !== p); };
      // At midnight: first what closed beyond its Kijun, then the coins whose conditions are all met since yesterday.
      for (const p of [...held]) { const b = bars[p.m]!; const i = where[p.m]!.get(now); if (i === undefined) { close(p, p.last, 'delisted'); continue; } if ((b.c[i - 1]! - studies[p.m]!.kijun[i - 1]!) * p.dir < 0) close(p, b.o[i]!, 'kijun'); }
      const fresh = bars.flatMap((b, m) => { const i = where[m]!.get(now); if (i === undefined || i < 80 || held.some((p) => p.m === m)) return []; const s = studies[m]!; const dir = s.aligned[i - 1]!; const d = at(b.t[i - 1]!); return dir !== 0 && s.aligned[i - 2] !== dir && volumes[m]![d]! > 0 && volumes[m]![d]! >= limit[d]! ? [{ m, i, dir, volume: volumes[m]![d]! }] : []; }).sort((x, y) => y.volume - x.volume);
      const money = equity;
      for (const { m, i, dir } of fresh) {
        if (held.length >= slots) { full += 1; continue; }
        const b = bars[m]!; const entry = b.o[i]!; const atr = studies[m]!.atr[i - 1]!;
        const size = Math.min((0.01 * entry) / (3 * atr), 0.2) * money;
        if (size < 10) { small += 1; continue; }
        held.push({ m, dir, size, entry, last: entry, stop: entry - dir * safety * atr, from: now }); fee(m, size); opened += 1; sizes.push(size / money);
      }
      for (const p of [...held]) {
        const b = bars[p.m]!; const i = where[p.m]!.get(now)!;
        equity -= (p.dir * (b.f[i] || 0) * p.size * b.o[i]!) / p.entry;
        const against = p.dir === 1 ? b.l[i]! : b.h[i]!;
        if ((p.stop - against) * p.dir >= 0) { close(p, p.dir === 1 ? Math.min(b.o[i]!, p.stop) : Math.max(b.o[i]!, p.stop), 'stop'); stopped += 1; continue; }
        equity += (p.size * p.dir * (b.c[i]! - p.last)) / p.entry; p.last = b.c[i]!;
      }
      series.push([now, equity / before - 1]); counts.push(held.length);
      const usd = held.map((p) => (p.dir * p.size * p.last) / p.entry / equity);
      gross.push(usd.reduce((a, x) => a + Math.abs(x), 0)); net.push(usd.reduce((a, x) => a + x, 0));
    }
    return { series, log, opened, stopped, small, full, worst, counts, gross, net, sizes };
  };
  return play;
}

function trial() {
  const play = simulator();
  const at_ = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))]!;
  for (const [name, r] of [['no safety stop', play(30, 1e9)], ['safety stop 3 ATR', play(30, 3)], ['safety stop 4 ATR', play(30, 4)], ['safety stop 6 ATR', play(30, 6)], ['3 ATR, double costs', play(30, 3, 2)], ['3 ATR, 20 coins', play(20, 3)], ['3 ATR, 50 coins', play(50, 3)]] as const) {
    console.log(line(name, r.series), [...byYear(r.series)].map(([y, f]) => `${y} ${pct(f.total)}`).join('  '), `| opened ${r.opened} stopped ${r.stopped} refused: full ${r.full}, under 10 USDC ${r.small}; worst trade ${pct(r.worst, 2)} of the capital`);
    const v = r.series.map(([, x]) => x); const windows = (n: number) => v.slice(0, -n + 1 || undefined).map((_, i) => v.slice(i, i + n).reduce((a, x) => a * (1 + x), 1) - 1);
    const [half, quarter, week] = [windows(182), windows(91), windows(7)];
    const falls = v.slice(0, -181).map((_, i) => figures(r.series.slice(i, i + 182)).drawdown);
    console.log(`   26 weeks: 5% ${pct(at_(half, 0.05))} 10% ${pct(at_(half, 0.1))} 25% ${pct(at_(half, 0.25))} median ${pct(at_(half, 0.5))} 75% ${pct(at_(half, 0.75))} worst ${pct(at_(half, 0))} negative ${pct(half.filter((x) => x < 0).length / half.length, 0)} | 13 weeks: 5% ${pct(at_(quarter, 0.05))} negative ${pct(quarter.filter((x) => x < 0).length / quarter.length, 0)} | fall inside 26 weeks: median ${pct(at_(falls, 0.5))} 90% ${pct(at_(falls, 0.9))} worst ${pct(at_(falls, 1))}`);
    console.log(`   a normal week ±${pct(std(week))}; positions median ${at_(r.counts, 0.5)}, none on ${pct(r.counts.filter((x) => x === 0).length / r.counts.length, 0)} of the days, ten on ${pct(r.counts.filter((x) => x === 10).length / r.counts.length, 0)}; gross median ${pct(at_(r.gross, 0.5), 0)} max ${pct(at_(r.gross, 1), 0)}; net max long ${pct(at_(r.net, 1), 0)} short ${pct(at_(r.net, 0), 0)}; one position median ${pct(at_(r.sizes, 0.5))} smallest ${pct(at_(r.sizes, 0))} largest ${pct(at_(r.sizes, 1))}; opened a week ${(r.opened / (r.series.length / 7)).toFixed(1)}`);
  }
}

/**
 * The rules of the app (packages/strategies/src/ichimoku) on the same candles, against the simulator above: every trade
 * with its days and its reason, then the money. Both pay the same costs; the app's stops fill 1% worse than their level.
 */
async function lab() {
  const rules: typeof Rules = await import('../../../packages/strategies/src/index.ts');
  const { decimalFromNumber: text } = await import('../../../packages/core/src/index.ts');
  const { IchimokuTrial, newIchimokuTrial, parseIchimokuConfig, viewCoins, ICHIMOKU_RULES } = rules;
  const panel = hyperliquidPanel(); const start = day('2024-01-01'); const H = 3_600_000;
  const days = new Map([...panel.values()].map((c) => {
    const list: MarketCandle[] = [];
    for (let i = c.first; i <= c.last; i++) if (tradesOn(c, i)) list.push({ start: new Date(dateOf(i)), open: text(c.open[i]!), high: text(c.high[i]!), low: text(c.low[i]!), close: text(c.close[i]!), volume: text((c.volume[i]! * 4) / (c.open[i]! + c.high[i]! + c.low[i]! + c.close[i]!)) });
    return [c.symbol, list] as const;
  }));
  const place = new Map([...days].map(([coin, list]) => [coin, new Map(list.map((d, k) => [d.start.getTime(), k]))]));
  const candle = (coin: string, t: number) => { const k = place.get(coin)?.get(t); return k === undefined ? undefined : days.get(coin)![k]; };
  const quotes = (t: number, column: 'open' | 'close') => new Map([...days.keys()].flatMap((coin) => { const c = candle(coin, t); return c ? [[coin, { venue: 'hyperliquid', coin, mark: c[column], funding: text(0), volume24h: text(0) }] as const] : []; }));
  // With the 4.5 basis points of fee, what the simulator pays on each side.
  const book = (coin: string, t: number): PerpBook | undefined => { const c = candle(coin, t); if (!c) return undefined; const away = sideCost(`${coin}USDT`) / 1e4 - 0.00045; const o = Number(c.open); return { bids: [{ price: text(o * (1 - away)), size: text(1e12) }], asks: [{ price: text(o * (1 + away)), size: text(1e12) }] }; };
  const config = parseIchimokuConfig({ kind: 'ichimoku', capital: '1000' }); const state = newIchimokuTrial(config, start);
  const series: Daily = []; const log: string[] = []; const from = new Map<string, number>(); let before = 1000;
  for (let i = Math.round((start - dateOf(0)) / DAY); i < DAYS; i++) {
    const t = dateOf(i); const trialNow = new IchimokuTrial(state, config); const now = t + 60_000;
    const closed = (e: Rules.BasketEvent) => { if (e.kind === 'closed') log.push(tradeText(String(e.details.coin), e.details.side === 'long' ? 1 : -1, from.get(String(e.details.coin))!, t, String(e.details.reason))); };
    const open = quotes(t, 'open');
    if (open.size === 0) continue;
    // Three steps without a price: a coin that left the list is settled.
    for (const h of [0, 3]) trialNow.follow(open, t + h * H);
    for (const p of [...trialNow.leaving()]) closed(trialNow.leave(p, undefined));
    // Like the worker, only the coins the venue quotes: one that was closed does not take a place among the 30.
    const window = new Map([...days].filter(([coin]) => open.has(coin)).map(([coin, list]) => { const end = place.get(coin)!.get(t) ?? list.length; return [coin, list.slice(Math.max(0, end - ICHIMOKU_RULES.readDays), end)] as const; }));
    trialNow.review({ day: t, coins: viewCoins(window, t, new Set(trialNow.account.positions.map((p) => p.coin))), unread: [] });
    for (const p of [...trialNow.leaving()]) closed(trialNow.leave(p, book(p.coin, t)));
    for (const signal of trialNow.signals(now)) if (trialNow.open(signal, open, book(signal.coin, t), now).kind === 'opened') from.set(signal.coin, t);
    trialNow.payFunding((coin, hour) => text(hour === t ? panel.get(coin)!.funding[i]! || 0 : 0), open, t + DAY);
    trialNow.stopOut(new Map(trialNow.account.positions.map((p) => { const c = candle(p.coin, t)!; return [p.coin, { from: t, minutes: [{ start: t, low: c.low, high: c.high, close: p.side === 'long' ? c.high : c.low }] }]; })), t + DAY).forEach(closed);
    trialNow.follow(quotes(t, 'close'), t + DAY - 1); trialNow.measure();
    const equity = Number(trialNow.account.equity()); series.push([t, equity / before - 1]); before = equity;
  }
  const theirs = simulator()(30, 3);
  const [a, b] = [new Set(theirs.log), new Set(log)];
  console.log(line('simulator', theirs.series)); console.log(line('the app', series));
  console.log(`trades closed: simulator ${a.size}, app ${b.size}, the same ${[...a].filter((x) => b.has(x)).length}; stops ${theirs.stopped} and ${state.stops}; left for lack of places ${theirs.full} and ${state.crowdedOut}`);
  console.log('only the simulator', [...a].filter((x) => !b.has(x)).slice(0, 12)); console.log('only the app', log.filter((x) => !a.has(x)).slice(0, 12));
}

const which = process.argv[2];
if (which === 'trial') trial();
else if (which === 'lab') await lab();
else if (which === 'closer') closer(process.argv[3] ?? 'years');
else if (which === 'coins') coins(); else if (which === 'majors') majors(); else await stocks();
