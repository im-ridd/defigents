import { Book } from './book.ts';
import { fiveMinutes, hourlyFunding, HOUR, resample, type Candle } from './candles.ts';
import { catalogStrategy } from '../../../packages/strategies/src/index.ts';
import { engineRun } from './existing.ts';
import { DAY, drawdown, pct } from './stats.ts';

/**
 * Checks this spike's account (Book) against the engine: the strategy "Trend following" v1 written again from its
 * description, with its own indicators, must give the engine's result. `node src/validate.ts BTC`
 */
const BAR = 4 * HOUR;
/** The averages start as many bars before as the engine's do. */
const WARMUP = catalogStrategy('trend-following')!.warmupBars * BAR;

function ema(values: readonly number[], n: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  values.forEach((v, i) => {
    if (i < n) sum += v;
    if (i === n - 1) out[i] = sum / n;
    if (i >= n) out[i] = out[i - 1]! + (2 / (n + 1)) * (v - out[i - 1]!);
  });
  return out;
}

function atr(c: readonly Candle[], n: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  let sum = 0;
  for (let i = 1; i < c.length; i++) {
    const range = Math.max(c[i]!.h, c[i - 1]!.c) - Math.min(c[i]!.l, c[i - 1]!.c);
    if (i <= n) sum += range;
    if (i === n) out[i] = sum / n;
    if (i > n) out[i] = (out[i - 1]! * (n - 1) + range) / n;
  }
  return out;
}

function trendBySpike(coin: string, from: number, to: number) {
  const raw = fiveMinutes(coin);
  const bars = resample(raw, BAR).filter((c) => c.t >= from - WARMUP && c.t < to);
  const days = resample(raw, DAY).filter((c) => c.t >= Math.ceil((from - WARMUP) / DAY) * DAY && c.t < to);
  const funding = hourlyFunding(coin);
  const closes = bars.map((b) => b.c);
  const [fast, slow, range] = [ema(closes, 20), ema(closes, 50), atr(bars, 14)];
  const average = new Map(ema(days.map((d) => d.c), 50).map((v, i) => [days[i]!.t, { close: days[i]!.c, trend: v }]));
  const book = new Book(1000);
  const returns: number[] = [];
  let [equity, dayStart, trades, streak, pausedUntil, stop, best, opened] = [1000, 1000, 0, 0, 0, 0, 0, 0];
  let want: 'long' | 'short' | 'flat' | null = null;
  const lot = coin === 'BTC' ? 1e5 : 1e4;
  const slippage = (b: Candle, units: number) => 2 + ((b.h - b.l) / b.o) * 10_000 * Math.sqrt(Math.abs(units) / b.v);
  const fill = (b: Candle, units: number, reference: number, extra: number) => {
    const price = reference * (1 + (Math.sign(units) * (slippage(b, units) + extra)) / 10_000);
    book.trade(coin, units, price, 4.5);
  };
  const closed = (at: number) => {
    trades += 1;
    if (book.cash >= opened) streak = 0;
    else if (++streak === 4) [streak, pausedUntil] = [0, at + 6 * BAR];
  };
  let size = 0;
  bars.forEach((bar, i) => {
    if (bar.t < from) {
      if (bar.t + BAR < from) return;
    } else {
      const held = book.units.get(coin) ?? 0;
      if (want !== null && held !== 0) {
        fill(bar, -held, bar.o, 0);
        closed(bar.t);
      }
      if (want === 'long' || want === 'short') {
        opened = book.cash;
        fill(bar, want === 'long' ? size : -size, bar.o, 0);
        best = 0;
      }
      want = null;
      const units = book.units.get(coin) ?? 0;
      for (let h = bar.t; h < bar.t + BAR; h += HOUR) book.pay(coin, funding.get(h) ?? 0, bar.o);
      if (units !== 0) {
        const side = Math.sign(units);
        const trail = best === 0 ? stop : best - side * 3 * range[i - 1]!;
        const level = side > 0 ? Math.max(stop, trail) : Math.min(stop, trail);
        const worst = side > 0 ? bar.l : bar.h;
        if ((worst - level) * side <= 0) {
          fill(bar, -units, (bar.o - level) * side <= 0 ? bar.o : level, 3);
          closed(bar.t);
        } else {
          const good = side > 0 ? bar.h : bar.l;
          best = best === 0 ? good : side > 0 ? Math.max(best, good) : Math.min(best, good);
        }
      }
      const now = book.equity(() => bar.c);
      returns.push(now / equity - 1);
      equity = now;
    }
    // The decision at the close.
    const at = bar.t + BAR;
    if (at % DAY === 0) dayStart = equity;
    const units = book.units.get(coin) ?? 0;
    const filter = average.get(Math.floor(at / DAY) * DAY - DAY);
    const up = fast[i - 1]! <= slow[i - 1]! && fast[i]! > slow[i]!;
    const down = fast[i - 1]! >= slow[i - 1]! && fast[i]! < slow[i]!;
    const long = up && filter!.close > filter!.trend;
    const short = down && filter!.close < filter!.trend;
    if (units > 0 && down) want = 'flat';
    if (units < 0 && up) want = 'flat';
    const enter = long && units <= 0 ? 1 : short && units >= 0 ? -1 : 0;
    if (enter === 0) return;
    if (units !== 0) want = 'flat';
    const lost = equity - 1000 <= -250 || equity - dayStart <= -50 || at < pausedUntil;
    if (lost) return;
    const distance = 2.5 * range[i]!;
    const base = Math.min(1000, equity);
    size = Math.floor(Math.min((base * 0.01) / distance, (base * 3) / bar.c) * lot) / lot;
    stop = bar.c - enter * distance;
    want = enter > 0 ? 'long' : 'short';
  });
  const last = bars.at(-1)!;
  const units = book.units.get(coin) ?? 0;
  if (units !== 0) {
    fill(last, -units, last.c, 0);
    trades += 1;
  }
  return { ret: book.cash / 1000 - 1, dd: drawdown(returns), trades, costs: book.costs, funding: book.funding };
}

const coin = process.argv[2] ?? 'BTC';
const periods = [2021, 2022, 2023, 2024, 2025, 2026].map((y): [number, number] => [Date.UTC(y, 0, 1), Math.min(Date.UTC(2026, 11, 23), Date.UTC(y + 1, 0, 1))]);
const engine = engineRun('trend-following', coin, periods);
periods.forEach(([from, to], i) => {
  const mine = trendBySpike(coin, from, to);
  const m = engine[i]!.metrics;
  console.log(
    `${coin} ${new Date(from).getUTCFullYear()}  engine ${pct(m.totalReturn, 2)} dd ${pct(-m.maxDrawdown, 2)} trades ${m.trades} fees ${Number(m.fees).toFixed(2)} funding ${Number(m.funding).toFixed(2)}` +
      `  |  spike ${pct(mine.ret, 2)} dd ${pct(-mine.dd, 2)} trades ${mine.trades} fees ${mine.costs.toFixed(2)} funding ${mine.funding.toFixed(2)}`,
  );
});
