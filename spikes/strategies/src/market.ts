import { Book, type DayLog } from './book.ts';
import { fiveMinutes, hourlyFunding, type Candle } from './candles.ts';
import { DAY, type Daily } from './stats.ts';

/** Rules on one market: at every open they say which share of the capital to hold, knowing only the candles before. */
export const HOUR = 3_600_000;

export interface Run {
  series: Daily;
  days: DayLog[];
}

export interface Rules {
  /** Share of the capital wanted at the open of candle `i` (−1 is a short of the whole capital); undefined keeps it. */
  want: (i: number) => number | undefined;
  /** Distance of the stop from the entry price as a share of it, checked inside each candle. */
  stop?: number;
  /** Told when the stop closes the position at candle `i`. */
  onStop?: (i: number) => void;
}

const cache = new Map<string, Candle[]>();

/** Candles of a major of any length, counted from `offset` after midnight UTC. */
export function candles(coin: string, ms: number, offset = 0): Candle[] {
  const key = `${coin}-${ms}-${offset}`;
  const known = cache.get(key);
  if (known) return known;
  const raw = fiveMinutes(coin);
  const out: Candle[] = [];
  let last: Candle | undefined;
  for (let i = 0; i < raw.length; i += 6) {
    const t = Math.floor((raw[i]! - offset) / ms) * ms + offset;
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
  cache.set(key, out);
  return out;
}

const fundingCache = new Map<string, Map<number, number>>();
export function fundingOf(coin: string): Map<number, number> {
  if (!fundingCache.has(coin)) fundingCache.set(coin, hourlyFunding(coin));
  return fundingCache.get(coin)!;
}

/** The funding of the hours that start inside a candle. */
function paidIn(funding: ReadonlyMap<number, number> | undefined, t: number, ms: number): number {
  if (!funding) return 0;
  let sum = 0;
  for (let h = Math.ceil(t / HOUR) * HOUR; h < t + ms; h += HOUR) sum += funding.get(h) ?? 0;
  return sum;
}

/** Trades the rules on the candles from `from` on; candles must not cross midnight UTC. */
export function follow(bars: readonly Candle[], rules: Rules, o: { from: number; bps: number; funding?: ReadonlyMap<number, number> }): Run {
  const book = new Book(1000);
  const ms = bars[1]!.t - bars[0]!.t;
  const out: Run = { series: [], days: book.days };
  let [held, entry, before] = [0, 0, 1000];
  for (let i = Math.max(1, bars.findIndex((b) => b.t >= o.from)); i < bars.length; i++) {
    const bar = bars[i]!;
    const wanted = rules.want(i);
    const units = book.units.get('x') ?? 0;
    if (wanted !== undefined && wanted !== held) {
      book.trade('x', (wanted * book.equity(() => bar.o)) / bar.o - units, bar.o, o.bps);
      [held, entry] = [wanted, bar.o];
    }
    if (held !== 0) {
      book.pay('x', paidIn(o.funding, bar.t, ms), bar.o);
      const level = entry * (1 - Math.sign(held) * (rules.stop ?? Infinity));
      if (rules.stop !== undefined && (held > 0 ? bar.l <= level : bar.h >= level)) {
        const at = held > 0 ? Math.min(bar.o, level) : Math.max(bar.o, level);
        book.trade('x', -(book.units.get('x') ?? 0), at, o.bps);
        held = 0;
        rules.onStop?.(i);
      }
    }
    if ((bar.t + ms) % DAY === 0 || i === bars.length - 1) {
      const equity = book.equity(() => bar.c);
      const t = Math.floor(bar.t / DAY) * DAY;
      out.series.push([t, equity / before - 1]);
      book.endDay(t, before);
      before = equity;
    }
  }
  return out;
}

export const costOf = (coin: string) => (coin === 'SOL' ? 8.5 : 6.5);

/** The simple moving average of the closes up to each candle, itself included. */
export function sma(values: readonly number[], n: number): number[] {
  let sum = 0;
  return values.map((x, i) => {
    sum += x - (i >= n ? values[i - n]! : 0);
    return i >= n - 1 ? sum / n : NaN;
  });
}

/** Wilder's smoothing, as in RSI, ATR and ADX. */
export function wilder(values: readonly number[], n: number, start = 0): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = start; i < values.length; i++) {
    if (i < start + n) {
      sum += values[i]!;
      if (i === start + n - 1) out[i] = sum / n;
    } else out[i] = (out[i - 1]! * (n - 1) + values[i]!) / n;
  }
  return out;
}

export function rsi(closes: readonly number[], n: number): number[] {
  const change = closes.map((c, i) => (i === 0 ? 0 : c - closes[i - 1]!));
  const up = wilder(change.map((x) => Math.max(0, x)), n, 1);
  const down = wilder(change.map((x) => Math.max(0, -x)), n, 1);
  return closes.map((_, i) => 100 - 100 / (1 + up[i]! / down[i]!));
}

export function atr(bars: readonly Candle[], n: number): number[] {
  return wilder(bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h, bars[i - 1]!.c) - Math.min(b.l, bars[i - 1]!.c))), n, 1);
}

export function ema(values: readonly number[], n: number): number[] {
  const out: number[] = [];
  const k = 2 / (n + 1);
  values.forEach((x, i) => out.push(i === 0 ? x : out[i - 1]! + k * (x - out[i - 1]!)));
  return out;
}
