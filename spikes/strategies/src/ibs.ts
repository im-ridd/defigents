import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { DayLog } from './book.ts';
import { json } from './net.ts';
import { between, byYear, day, DAY, figures, line, mean, pct, std, type Daily } from './stats.ts';

/**
 * Candidate C: buy the S&P 500 or the Nasdaq 100 at the close of New York when it closes in the lowest tenth of its
 * range, sell at the next close. Prices of SPY and QQQ (Yahoo, adjusted), costs of the Hyperliquid perps.
 * `node src/ibs.ts`
 */
export interface Session {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

const OUT = new URL('../output/', import.meta.url);
export const PUBLISHED = day('2013-05-13');

export async function sessions(symbol: string): Promise<Session[]> {
  const file = new URL(`${symbol}.json`, OUT);
  if (!existsSync(file)) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?period1=0&period2=${day('2026-12-23') / 1000}&interval=1d&events=div%2Csplit`;
    const { chart } = await json(url);
    const [r] = chart.result;
    const q = r.indicators.quote[0];
    const adjusted = r.indicators.adjclose[0].adjclose;
    const rows = r.timestamp.map((s: number, i: number) => {
      const k = adjusted[i] / q.close[i];
      return { t: Math.floor((s * 1000) / DAY) * DAY, o: q.open[i] * k, h: q.high[i] * k, l: q.low[i] * k, c: adjusted[i] };
    });
    writeFileSync(file, JSON.stringify(rows.filter((x: Session) => x.c > 0 && x.h > 0 && x.l > 0)));
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

export interface IbsOptions {
  threshold: number;
  size: number;
  /** Basis points per side, and funding a year on the value held. */
  bps: number;
  funding: number;
  aboveAverage?: boolean;
}

export const MAIN: IbsOptions = { threshold: 0.1, size: 2, bps: 1.5, funding: 0.055 };

export interface IbsResult {
  series: Daily;
  days: DayLog[];
  trades: { t: number; net: number }[];
  held: number;
}

/** One market: the position is `size` times the equity, set again at every close that asks for it. */
export function ibs(rows: readonly Session[], o: IbsOptions): IbsResult {
  const series: Daily = [];
  const logs: DayLog[] = [];
  const trades: { t: number; net: number }[] = [];
  let held = 0;
  let [inside, open] = [false, 1];
  let sum = 0;
  rows.forEach((row, i) => {
    const before = rows[i - 1];
    if (before) {
      const days = (row.t - before.t) / DAY;
      const funding = inside ? (o.size * o.funding * days) / 365 : 0;
      const gross = inside ? o.size * (row.c / before.c - 1) - funding : 0;
      if (inside) held += 1;
      const range = row.h - row.l;
      const average = i >= 200 ? sum / 200 : Infinity;
      const wants = range > 0 && (row.c - row.l) / range < o.threshold && (!o.aboveAverage || row.c > average);
      const cost = wants !== inside ? (o.size * o.bps) / 10_000 : 0;
      const net = gross - cost;
      if (inside || wants) open *= 1 + net;
      if (inside && !wants) {
        trades.push({ t: row.t, net: open - 1 });
        open = 1;
      }
      series.push([row.t, net]);
      logs.push({ t: row.t, orders: wants === inside ? 0 : 1, costs: cost, funding });
      inside = wants;
    }
    sum += row.c - (i >= 200 ? rows[i - 200]!.c : 0);
  });
  return { series, days: logs, trades, held: held / rows.length };
}

/** Fills the days without a session with zeros, so that figures use calendar days like crypto. */
export function calendar(series: Daily): Daily {
  const known = new Map(series);
  const out: Daily = [];
  for (let t = series[0]![0]; t <= series.at(-1)![0]; t += DAY) out.push([t, known.get(t) ?? 0]);
  return out;
}

export function average(all: readonly Daily[], from: number): Daily {
  const maps = all.map((s) => new Map(s));
  const days = [...new Set(all.flatMap((s) => s.map(([t]) => t)))].filter((t) => t >= from).sort((a, b) => a - b);
  return days.map((t) => [t, mean(maps.map((m) => m.get(t) ?? 0))]);
}

if (import.meta.main) {
  const [spy, qqq] = [await sessions('SPY'), await sessions('QQQ')];
  console.log('SPY', spy.length, new Date(spy[0]!.t).toISOString().slice(0, 10), 'QQQ', qqq.length, new Date(qqq.at(-1)!.t).toISOString().slice(0, 10));
}
