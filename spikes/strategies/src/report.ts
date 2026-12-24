import { writeFileSync } from 'node:fs';
import type { DayLog } from './book.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { between, DAY, figures, line, pct, regimes, yearOf, type Daily, type Regime } from './stats.ts';

/** What every candidate shows: the whole period, before and after the publication, years and phases of the market. */
export function btcPhases(): Map<number, Regime> {
  return regimes(dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY)));
}

function row(name: string, series: Daily, days: readonly DayLog[]): string {
  const f = figures(series);
  const sum = (key: 'orders' | 'costs' | 'funding') => days.reduce((s, d) => s + d[key], 0);
  const annual = series.length > 380 ? ` (${pct(f.annual)}/y)` : '';
  return `${name.padEnd(12)} ${String(f.days).padStart(5)}d  net ${pct(f.total).padStart(7)}${annual}  dd ${pct(-f.drawdown).padStart(7)}  orders ${String(Math.round(sum('orders'))).padStart(6)}  costs ${pct(-sum('costs')).padStart(7)}  funding ${pct(-sum('funding')).padStart(7)}`;
}

export function report(series: Daily, days: readonly DayLog[], phase: ReadonlyMap<number, Regime>, published: number): void {
  console.log(line('whole period', series));
  console.log(line('before publication', between(series, 0, published)));
  console.log(line('after publication', between(series, published)));
  for (const year of new Set(series.map(([t]) => yearOf(t)))) {
    console.log(row(String(year), series.filter(([t]) => yearOf(t) === year), days.filter((d) => yearOf(d.t) === year)));
  }
  for (const which of ['bull', 'range', 'bear'] as const) {
    console.log(row(which, series.filter(([t]) => phase.get(t) === which), days.filter((d) => phase.get(d.t) === which)));
    const after = between(series, published).filter(([t]) => phase.get(t) === which);
    console.log(row(`${which} after`, after, days.filter((d) => d.t >= published && phase.get(d.t) === which)));
  }
}

/** Averages the series of several markets, each with its own share of the capital, day by day. */
export function average(parts: readonly { series: Daily; days: readonly DayLog[] }[]): { series: Daily; days: DayLog[] } {
  const all = [...new Set(parts.flatMap((p) => p.series.map(([t]) => t)))].sort((a, b) => a - b);
  const returns = parts.map((p) => new Map(p.series));
  const logs = parts.map((p) => new Map(p.days.map((d) => [d.t, d])));
  const n = parts.length;
  return {
    series: all.map((t) => [t, returns.reduce((s, r) => s + (r.get(t) ?? 0), 0) / n]),
    days: all.map((t) => ({
      t,
      orders: logs.reduce((s, l) => s + (l.get(t)?.orders ?? 0), 0),
      costs: logs.reduce((s, l) => s + (l.get(t)?.costs ?? 0), 0) / n,
      funding: logs.reduce((s, l) => s + (l.get(t)?.funding ?? 0), 0) / n,
    })),
  };
}

export function save(name: string, value: unknown): void {
  writeFileSync(new URL(`../output/result-${name}.json`, import.meta.url), JSON.stringify(value));
}
