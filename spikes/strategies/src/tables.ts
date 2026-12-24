import { existsSync, readFileSync } from 'node:fs';
import type { DayLog } from './book.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { btcPhases } from './report.ts';
import { DAY, day, figures, yearOf, type Daily, type Regime } from './stats.ts';

/** The tables of the document, year by year and phase by phase, from the saved results. `node src/tables.ts` */
interface Result {
  series: Daily;
  days: DayLog[];
}
const FROM = day('2020-01-01');
const path = (name: string) => new URL(`../output/${name}.json`, import.meta.url);
const load = (name: string): Result => {
  const data: Result = existsSync(path(name)) ? JSON.parse(readFileSync(path(name), 'utf8')) : { series: [], days: [] };
  return { series: data.series.filter(([t]) => t >= FROM), days: data.days?.filter((d) => d.t >= FROM) ?? [] };
};

const BOTS = [
  ...['BTC', 'ETH'].map((c) => `existing-trend-following-${c}`),
  ...['breakout', 'support-resistance'].flatMap((s) => ['BTC', 'ETH', 'SOL'].map((c) => `existing-${s}-${c}`)),
];
/** The eight bots together, from the year when all of them run; the engine gives trades and fees by year. */
function bots(): Result {
  const parts = BOTS.map((b) => new Map(load(b).series));
  const days = [...parts[0]!.keys()].filter((t) => t >= day('2021-01-01'));
  return { series: days.map((t) => [t, parts.reduce((s, p) => s + (p.get(t) ?? 0), 0) / parts.length]), days: [] };
}
function btc(): Result {
  const closes = dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY));
  return { series: closes.slice(1).map(([t, c], i): [number, number] => [t, c / closes[i]![1] - 1]).filter(([t]) => t >= FROM), days: [] };
}

const columns: [string, Result][] = [
  ['A. Funding fra monete', load('result-carry')],
  ['A su Hyperliquid', load('result-hyperliquid-carry')],
  ['A come da scheda, Binance', load('result-paper-binance')],
  ['A come da scheda, Hyperliquid', load('result-paper-hyperliquid')],
  ['B. Trend, paniere', load('result-trend')],
  ['C. Indici azionari', load('result-ibs')],
  ['D. Nuove quotazioni', load('result-listings')],
  ['E. Griglia', load('result-grid')],
  ['Gli otto bot', bots()],
  ['BTC fermo', btc()],
];
const phase = btcPhases();
const comma = (v: number) => v.toFixed(1).replace('.', ',').replace('-', '−').replace(/^−0,0$/, '0,0');
const signed = (v: number) => `${v > 0.0004 ? '+' : ''}${comma(v * 100)}%`;
const COMMON = day('2021-01-01');
const inPhase = (which: Regime) => (t: number) => t >= COMMON && phase.get(t) === which;
const rows: [string, (t: number) => boolean, boolean][] = [
  ...[2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y): [string, (t: number) => boolean, boolean] => [String(y), (t) => yearOf(t) === y, false]),
  // The phases from the year when every column but Hyperliquid's is there, so they can be compared.
  ['Rialzo, all’anno', inPhase('bull'), true],
  ['Laterale, all’anno', inPhase('range'), true],
  ['Ribasso, all’anno', inPhase('bear'), true],
];
function table(title: string, shown: typeof columns, cell: (r: Result, test: (t: number) => boolean, yearly: boolean) => string): void {
  console.log(`\n${title}\n| | ${shown.map(([n]) => n).join(' | ')} |\n|---|${shown.map(() => '---:|').join('')}`);
  for (const [name, test, yearly] of rows) console.log(`| ${name} | ${shown.map(([, r]) => cell(r, test, yearly)).join(' | ')} |`);
}
const netAndFall = (r: Result, test: (t: number) => boolean, yearly: boolean): string => {
  const part = r.series.filter(([t]) => test(t));
  if (part.length === 0) return '—';
  const f = figures(part);
  return `${signed(yearly ? f.annual : f.total)} (−${comma(f.drawdown * 100)}%)`;
};
table('Rendimento netto (perdita massima)', columns, netAndFall);
const twice: [string, Result][] = columns.slice(0, 8).filter(([, r]) => r.series.length > 0).flatMap(([name], i) => {
  const file = ['carry', '', 'paper-binance', 'paper-hyperliquid', 'trend', 'ibs', 'listings', 'grid'][i];
  return file ? [[name, load(`result-${file}-twice`)] as [string, Result]] : [];
});
table('Costi raddoppiati: rendimento netto (perdita massima)', twice, netAndFall);
table('Ordini · costi · funding incassato (+) o pagato (−)', columns.slice(0, 8), (r, test, yearly) => {
  const part = r.days.filter((d) => test(d.t));
  const length = r.series.filter(([t]) => test(t)).length;
  if (length === 0) return '—';
  const sum = (key: 'orders' | 'costs' | 'funding') => part.reduce((s, d) => s + d[key], 0) / (yearly ? length / 365 : 1);
  return `${Math.round(sum('orders')).toLocaleString('de-DE')} · ${comma(sum('costs') * 100)}% · ${signed(-sum('funding'))}`;
});
const counted = (which: Regime) => [...phase].filter(([t, p]) => t >= COMMON && t < day('2026-12-23') && p === which).length;
console.log(`\nDays since 2021: bull ${counted('bull')}, range ${counted('range')}, bear ${counted('bear')}`);
