import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dateOf, DAYS, loadPanel, median, trades, window } from './panel.ts';

/** Hourly candles of the coins traded the most, one file per coin: rows of open, high, low, close, volume in USDT. */
export const HOURLY = new URL('../output/hourly/', import.meta.url);
export const HOUR = 3_600_000;
const FIELDS = 5;

export interface Hours {
  symbol: string;
  /** Start of the first candle; row `k` is the hour `first + k`. Hours without trades are NaN. */
  first: number;
  rows: Float32Array;
}

export function saveHours(symbol: string, first: number, rows: Float32Array): void {
  writeFileSync(new URL(`${symbol}.f32`, HOURLY), Buffer.concat([Buffer.from(new Float64Array([first]).buffer), Buffer.from(rows.buffer)]));
}

export const hasHours = (symbol: string) => existsSync(new URL(`${symbol}.f32`, HOURLY));
export const withHours = () => readdirSync(HOURLY).filter((f) => f.endsWith('.f32')).map((f) => f.replace('.f32', ''));

export function loadHours(symbol: string): Hours {
  const raw = new Uint8Array(readFileSync(new URL(`${symbol}.f32`, HOURLY)));
  return { symbol, first: new Float64Array(raw.slice(0, 8).buffer)[0]!, rows: new Float32Array(raw.slice(8).buffer) };
}

/** One value of every hour on a common clock (hours since `from`), NaN outside the life of the coin. */
export function hourColumn(hours: Hours, field: 'open' | 'high' | 'low' | 'close' | 'volume', from: number, count: number): Float32Array {
  const at = ['open', 'high', 'low', 'close', 'volume'].indexOf(field);
  const shift = (hours.first - from) / HOUR;
  const out = new Float32Array(count).fill(NaN);
  for (let k = 0; k < hours.rows.length / FIELDS; k++) {
    if (k + shift >= 0 && k + shift < count) out[k + shift] = hours.rows[k * FIELDS + at]!;
  }
  return out;
}

/** The coins among the `top` by volume at the start of some month since 2020, delisted ones included. */
export function everTraded(top: number): string[] {
  const coins = [...loadPanel().values()];
  const out = new Set<string>();
  for (let i = 60; i < DAYS; i++) {
    if (new Date(dateOf(i)).getUTCDate() !== 1) continue;
    coins
      .filter((c) => i - c.first >= 30 && trades(c, i))
      .map((c) => ({ symbol: c.symbol.replace('#2', ''), volume: median(window(c.volume, i, 30)) }))
      .sort((a, b) => b.volume - a.volume)
      .slice(0, top)
      .forEach((c) => out.add(c.symbol));
  }
  return [...out];
}
