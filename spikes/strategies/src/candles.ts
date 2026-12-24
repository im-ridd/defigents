import { readFileSync } from 'node:fs';
import { DAY } from './stats.ts';

/** The three majors read from output/majors, and candles of any length built from the 5-minute ones. */
const DIR = new URL('../output/majors/', import.meta.url);
export const HOUR = 3_600_000;

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

const packed = (name: string) => new Float64Array(new Uint8Array(readFileSync(new URL(name, DIR))).buffer);
export const fiveMinutes = (coin: string): Float64Array => packed(`${coin}-5m.f64`);
/** One-minute candles, only for the days in a range and the day after each (`fetch-minutes.ts`). */
export const minutesInRanges = (coin: string): Float64Array => packed(`${coin}-1m-range.f64`);

export function resample(raw: Float64Array, ms: number): Candle[] {
  const out: Candle[] = [];
  let last: Candle | undefined;
  for (let i = 0; i < raw.length; i += 6) {
    const t = Math.floor(raw[i]! / ms) * ms;
    if (last?.t !== t) {
      last = { t, o: raw[i + 1]!, h: raw[i + 2]!, l: raw[i + 3]!, c: raw[i + 4]!, v: raw[i + 5]! };
      out.push(last);
      continue;
    }
    last.h = Math.max(last.h, raw[i + 2]!);
    last.l = Math.min(last.l, raw[i + 3]!);
    last.c = raw[i + 4]!;
    last.v += raw[i + 5]!;
  }
  return out;
}

const other = (coin: string): { funding: [number, number][]; spot: [number, number][] } =>
  JSON.parse(readFileSync(new URL(`${coin}-funding.json`, DIR), 'utf8'));

/** Binance pays every 8 hours: each hour before the payment takes its share, as the app does. */
export function hourlyFunding(coin: string): Map<number, number> {
  const out = new Map<number, number>();
  const paid = other(coin).funding.map(([t, r]): [number, number] => [Math.round(t / HOUR) * HOUR, r]);
  paid.forEach(([t, rate], i) => {
    const gap = i === 0 ? 8 : Math.min(8, Math.max(1, (t - paid[i - 1]![0]) / HOUR));
    for (let k = 1; k <= gap; k++) out.set(t - k * HOUR, rate / gap);
  });
  return out;
}

/** Daily closes since 2017: spot before the perp's first candle, the perp after. */
export function dailyCloses(coin: string, perp: readonly Candle[]): [number, number][] {
  const first = perp[0]!.t;
  const spot = other(coin).spot.filter(([t]) => t < first);
  return [...spot, ...perp.filter((c) => c.t % DAY === 0).map((c): [number, number] => [c.t, c.c])];
}
