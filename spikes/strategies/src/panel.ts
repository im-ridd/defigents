import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { DailyRow } from './fetch-daily.ts';
import { DAY } from './stats.ts';

/** Daily candles, volume and funding of every Binance USDT perp (delisted ones included), one column per day. */
const DIR = new URL('../output/daily/', import.meta.url);
export const FIRST = Date.UTC(2020, 0, 1);
export const DAYS = (Date.UTC(2026, 11, 23) - FIRST) / DAY;

/** Not coins: stablecoins, gold tokens, indexes of coins. */
const LEFT_OUT = new Set(
  'USDCUSDT BUSDUSDT TUSDUSDT FDUSDUSDT USDPUSDT USDEUSDT EURUSDT PAXGUSDT XAUTUSDT XAUUSDT BTCDOMUSDT DEFIUSDT FOOTBALLUSDT BLUEBIRDUSDT ALLUSDT'.split(' '),
);

/** Tickers given to another token after a long stop: from this day it is a new coin. */
const REUSED = new Map([
  ['LITUSDT', Date.UTC(2025, 11, 23)],
  ['PUMPUSDT', Date.UTC(2025, 6, 10)],
]);

export interface Coin {
  symbol: string;
  /** Index of the first and of the last day with trades. */
  first: number;
  last: number;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  funding: Float64Array;
}

const column = () => new Float64Array(DAYS).fill(NaN);

function december(): Record<string, [number, number][]> {
  const file = new URL('../output/funding-december.json', import.meta.url);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

export function loadPanel(): Map<string, Coin> {
  const coins = new Map<string, Coin>();
  const recent = december();
  const files = readdirSync(DIR).flatMap((name): [string, DailyRow[]][] => {
    const symbol = name.replace('.json', '');
    const rows: DailyRow[] = LEFT_OUT.has(symbol) ? [] : JSON.parse(readFileSync(new URL(name, DIR), 'utf8'));
    const again = REUSED.get(symbol) ?? Infinity;
    const [old, young] = [rows.filter((r) => r[0] < again), rows.filter((r) => r[0] >= again)];
    if (young.length > 0) recent[`${symbol}#2`] = recent[symbol] ?? [];
    if (young.length > 0) delete recent[symbol];
    return [[symbol, old], [`${symbol}#2`, young]];
  });
  for (const [symbol, rows] of files) {
    if (rows.length === 0) continue;
    const coin: Coin = { symbol, first: -1, last: -1, open: column(), high: column(), low: column(), close: column(), volume: column(), funding: column() };
    for (const [t, o, h, l, c, v, rate] of rows) {
      const i = Math.round((t - FIRST) / DAY);
      if (i < 0 || i >= DAYS) continue;
      if (coin.first === -1) coin.first = i;
      coin.last = i;
      coin.open[i] = o;
      coin.high[i] = h;
      coin.low[i] = l;
      coin.close[i] = c;
      coin.volume[i] = v;
      coin.funding[i] = rate;
    }
    for (const [t, rate] of recent[symbol] ?? []) {
      const i = Math.floor((Math.round(t / 60_000) * 60_000 - 1 - FIRST) / DAY);
      if (i >= 0 && i < DAYS && t >= Date.UTC(2026, 11, 1) + 60_000) coin.funding[i] = (coin.funding[i] || 0) + rate;
    }
    if (coin.first !== -1) coins.set(symbol, coin);
  }
  return coins;
}

export const dateOf = (i: number) => FIRST + i * DAY;
export const indexOf = (iso: string) => (Date.parse(`${iso}T00:00:00Z`) - FIRST) / DAY;
export const trades = (coin: Coin, i: number) => i >= coin.first && i <= coin.last && coin.volume[i]! > 0;

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/** The last `n` values before day `i` (excluded); days without trades count as zero volume. */
export function window(column: Float64Array, i: number, n: number): number[] {
  const out: number[] = [];
  for (let k = Math.max(0, i - n); k < i; k++) out.push(Number.isNaN(column[k]!) ? 0 : column[k]!);
  return out;
}

export function volatility(coin: Coin, i: number, n: number): number {
  const r: number[] = [];
  for (let k = i - n; k < i; k++) {
    if (k <= coin.first) continue;
    const x = coin.close[k]! / coin.close[k - 1]! - 1;
    if (!Number.isNaN(x)) r.push(x);
  }
  if (r.length < n * 0.8) return NaN;
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
}

/** Costs of the research: basis points per side. */
export const sideCost = (symbol: string) => (symbol === 'BTCUSDT' || symbol === 'ETHUSDT' ? 6.5 : 8.5);
