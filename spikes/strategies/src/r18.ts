import { existsSync, readFileSync } from 'node:fs';

/** Research 18: the rules, the account and the grid. The figures of `r18_bars.py` in, weekly results out. */
const PLACE = new URL('../output/r18/bars/', import.meta.url);
export const FRAMES = ['15m', '30m', '1h', '2h', '4h', '1d'] as const;
export type Frame = (typeof FRAMES)[number];
export const MAJORS = ['BTC', 'ETH', 'SOL'];
export const COST: Record<string, number> = { BTC: 6.5e-4, ETH: 6.5e-4, SOL: 8.5e-4, SILVER: 4e-4, OIL: 4e-4, GBPUSD: 2e-4, USDJPY: 2e-4 };

export interface Bars {
  name: string;
  tf: Frame;
  n: number;
  cost: number;
  day: Float64Array;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  /** Financing paid from the start of the history to the start of a candle. */
  paidLong: Float64Array;
  paidShort: Float64Array;
  way: Float64Array;
  ratio: Float64Array;
  live: Float64Array;
  atr: Float64Array;
}

const sums = (x: Float64Array): Float64Array => {
  const out = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) out[i + 1] = out[i]! + x[i]!;
  return out;
};

export const has = (tag: string, tf: Frame): boolean => existsSync(new URL(`${tag}-${tf}.f64`, PLACE));
export function load(tag: string, tf: Frame): Bars {
  const raw = new Float64Array(new Uint8Array(readFileSync(new URL(`${tag}-${tf}.f64`, PLACE))).buffer);
  const n = raw.length / 10;
  const column = (k: number) => Float64Array.from({ length: n }, (_, i) => raw[i * 10 + k]!);
  const [day, o, h, l, c, long, short, way, ratio, live] = Array.from({ length: 10 }, (_, k) => column(k)) as Float64Array[];
  const name = tag.split('-').at(-1)!;
  const fallback = tag.startsWith('trad') ? 1.5e-4 : 8.5e-4;
  const range = Float64Array.from({ length: n }, (_, i) => Math.max(h![i]!, i ? c![i - 1]! : c![0]!) - Math.min(l![i]!, i ? c![i - 1]! : c![0]!));
  return {
    name, tf, n, cost: COST[name] ?? fallback, day: day!, o: o!, h: h!, l: l!, c: c!, paidLong: sums(long!), paidShort: sums(short!), way: way!, ratio: ratio!, live: live!,
    atr: wilder(range, 14),
  };
}

// ---- indicators: a value at each close, NaN while warming up
function wilder(x: Float64Array, n: number): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  if (x.length <= n) return out;
  let v = 0;
  for (let i = 1; i <= n; i++) v += x[i]! / n;
  out[n] = v;
  for (let i = n + 1; i < x.length; i++) out[i] = v += (x[i]! - v) / n;
  return out;
}
function rsi(c: Float64Array, n: number): Float64Array {
  const d = (s: number) => Float64Array.from(c, (x, i) => Math.max(0, i ? s * (x - c[i - 1]!) : 0));
  const [up, down] = [wilder(d(1), n), wilder(d(-1), n)];
  return up.map((u, i) => 100 - 100 / (1 + u / down[i]!));
}
function ema(c: Float64Array, n: number): Float64Array {
  const out = new Float64Array(c.length).fill(NaN);
  if (c.length < n) return out;
  let v = 0;
  for (let i = 0; i < n; i++) v += c[i]! / n;
  out[n - 1] = v;
  for (let i = n; i < c.length; i++) out[i] = v += (c[i]! - v) * (2 / (n + 1));
  return out;
}
function band(c: Float64Array, n: number): [Float64Array, Float64Array] {
  const [mean, sd] = [new Float64Array(c.length).fill(NaN), new Float64Array(c.length).fill(NaN)];
  for (let i = n - 1; i < c.length; i++) {
    let [a, b] = [0, 0];
    for (let k = i - n + 1; k <= i; k++) a += c[k]!;
    a /= n;
    for (let k = i - n + 1; k <= i; k++) b += (c[k]! - a) ** 2;
    mean[i] = a;
    sd[i] = Math.sqrt(b / n);
  }
  return [mean, sd];
}
/** The highest (or lowest) of the `n` candles before each one. */
function before(x: Float64Array, n: number, sign: 1 | -1): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  const queue: number[] = [];
  let head = 0;
  for (let i = 0; i < x.length; i++) {
    while (head < queue.length && queue[head]! < i - n) head++;
    if (i >= n) out[i] = x[queue[head]!]!;
    while (queue.length > head && sign * x[queue.at(-1)!]! <= sign * x[i]!) queue.pop();
    queue.push(i);
  }
  return out;
}
/** The nearest turning point above and below the last close (`swings` of r15_old.py). */
function swings(b: Bars, strength: number, keep = 12): [Float64Array, Float64Array] {
  const size = 2 * strength + 1;
  const [res, sup] = [new Float64Array(b.n).fill(NaN), new Float64Array(b.n).fill(NaN)];
  const [top, low] = [before(b.h, size, 1), before(b.l, size, -1)];
  const [highs, lows]: [number[], number[]] = [[], []];
  for (let i = size - 1; i < b.n - 1; i++) {
    const [t, w] = [top[i + 1]!, low[i + 1]!];
    if (b.h[i - strength] === t && highs.push(t) > keep) highs.shift();
    if (b.l[i - strength] === w && lows.push(w) > keep) lows.shift();
    if (i + 1 < size * keep) continue;
    let [up, down] = [Infinity, -Infinity];
    for (const x of highs) if (x > b.c[i]! && x < up) up = x;
    for (const x of lows) if (x < b.c[i]! && x > down) down = x;
    res[i + 1] = up === Infinity ? t : up;
    sup[i + 1] = down === -Infinity ? w : down;
  }
  return [res, sup];
}

// ---- the grid
export interface Signals {
  long: Uint8Array;
  short: Uint8Array;
  leaveLong: Uint8Array;
  leaveShort: Uint8Array;
}
export type Family = 'breakout' | 'levels' | 'trend' | 'bollinger' | 'quick rsi' | 'new lows';
export interface Axis {
  name: string;
  values: readonly number[];
  /** Steps along it make neighbours; a choice without an order does not. */
  ordered: boolean;
}
const STOPS: Axis = { name: 'stop', values: [1.5, 2, 3, 4], ordered: true };
const WIDE: Axis = { name: 'stop', values: [2, 3, 5], ordered: true };
const TRAILS: Axis = { name: 'trail', values: [4, 6, 9, 0], ordered: true };
const NO_TRAIL: Axis = { name: 'trail', values: [0], ordered: false };
const WITH: Axis = { name: 'way', values: [0, 1], ordered: false };
const EITHER: Axis = { name: 'way', values: [0, 1, -1], ordered: false };
const axis = (name: string, values: readonly number[], ordered = true): Axis => ({ name, values, ordered });
export const FAMILIES: Record<Family, { calm: boolean; signal: readonly Axis[]; stop: Axis; trail: Axis; way: Axis }> = {
  breakout: { calm: true, signal: [axis('window', [20, 30, 45, 72, 110, 165, 250]), axis('exit', [1 / 6, 1 / 3, 2 / 3])], stop: STOPS, trail: TRAILS, way: WITH },
  levels: { calm: true, signal: [axis('strength', [10, 20, 40]), axis('exit', [24, 48, 96])], stop: STOPS, trail: TRAILS, way: WITH },
  trend: { calm: true, signal: [axis('averages', [0, 1, 2, 3])], stop: STOPS, trail: TRAILS, way: WITH },
  bollinger: { calm: false, signal: [axis('window', [20, 50]), axis('width', [1.5, 2, 2.5, 3]), axis('rsi', [50, 35, 30, 25])], stop: WIDE, trail: NO_TRAIL, way: EITHER },
  'quick rsi': { calm: false, signal: [axis('rsi', [2, 4, 7]), axis('below', [5, 10, 15, 20]), axis('exit', [5, 10, 20])], stop: WIDE, trail: NO_TRAIL, way: EITHER },
  'new lows': { calm: false, signal: [axis('window', [5, 10, 20, 50]), axis('exit', [5, 10, 20])], stop: WIDE, trail: NO_TRAIL, way: EITHER },
};
export const AVERAGES: readonly [number, number][] = [[10, 30], [16, 64], [20, 50], [50, 200]];
export const LIMITS = axis('limit', [0.8, 1, 1.2]);

export class Rules {
  readonly #b: Bars;
  readonly #kept = new Map<string, Float64Array | [Float64Array, Float64Array]>();
  constructor(b: Bars) {
    this.#b = b;
  }
  #once<T extends Float64Array | [Float64Array, Float64Array]>(key: string, make: () => T): T {
    let got = this.#kept.get(key);
    if (!got) this.#kept.set(key, (got = make()));
    return got as T;
  }
  #high = (n: number) => this.#once(`h${n}`, () => before(this.#b.h, n, 1));
  #low = (n: number) => this.#once(`l${n}`, () => before(this.#b.l, n, -1));
  #mean = (n: number) => this.#once(`m${n}`, () => band(this.#b.c, n));
  signals(family: Family, p: readonly number[]): Signals {
    const { c, n } = this.#b;
    const make = (long: (i: number) => boolean, short: (i: number) => boolean, leaveLong: (i: number) => boolean, leaveShort: (i: number) => boolean): Signals => {
      const flags = (f: (i: number) => boolean) => Uint8Array.from({ length: n }, (_, i) => (f(i) ? 1 : 0));
      return { long: flags(long), short: flags(short), leaveLong: flags(leaveLong), leaveShort: flags(leaveShort) };
    };
    if (family === 'breakout' || family === 'levels') {
      const window = family === 'breakout' ? Math.max(2, Math.round(p[0]! * p[1]!)) : p[1]!;
      const [top, low] = family === 'breakout' ? [this.#high(p[0]!), this.#low(p[0]!)] : this.#once(`s${p[0]}`, () => swings(this.#b, p[0]!));
      const [out, outUp] = [this.#low(window), this.#high(window)];
      return make((i) => c[i]! > top[i]!, (i) => c[i]! < low[i]!, (i) => c[i]! < out[i]!, (i) => c[i]! > outUp[i]!);
    }
    if (family === 'trend') {
      const [a, z] = AVERAGES[p[0]!]!;
      const [f, s] = [this.#once(`e${a}`, () => ema(c, a)), this.#once(`e${z}`, () => ema(c, z))];
      const up = (i: number) => i > 0 && f[i - 1]! <= s[i - 1]! && f[i]! > s[i]!;
      const down = (i: number) => i > 0 && f[i - 1]! >= s[i - 1]! && f[i]! < s[i]!;
      return make(up, down, down, up);
    }
    if (family === 'bollinger') {
      const [m, sd] = this.#mean(p[0]!);
      const r = this.#once('r14', () => rsi(c, 14));
      return make((i) => c[i]! < m[i]! - p[1]! * sd[i]! && r[i]! < p[2]!, (i) => c[i]! > m[i]! + p[1]! * sd[i]! && r[i]! > 100 - p[2]!, (i) => c[i]! >= m[i]!, (i) => c[i]! <= m[i]!);
    }
    const [m] = this.#mean(p.at(-1)!);
    if (family === 'quick rsi') {
      const r = this.#once(`r${p[0]}`, () => rsi(c, p[0]!));
      return make((i) => r[i]! < p[1]!, (i) => r[i]! > 100 - p[1]!, (i) => c[i]! > m[i]!, (i) => c[i]! < m[i]!);
    }
    const [top, low] = [this.#high(p[0]!), this.#low(p[0]!)];
    return make((i) => c[i]! < low[i]!, (i) => c[i]! > top[i]!, (i) => c[i]! > m[i]!, (i) => c[i]! < m[i]!);
  }
}

/** Which closes may open a position: 0 always, a limit for calm markets, the same limit negative for agitated ones. */
export const gate = (b: Bars, limit: number): Uint8Array =>
  Uint8Array.from({ length: b.n }, (_, i) => (b.live[i] && (limit === 0 || (limit > 0 ? b.ratio[i]! <= limit : b.ratio[i]! > -limit)) ? 1 : 0));

/** For each close, the next one (itself included) where a position may open: the flat stretches are skipped. */
const nexts = new WeakMap<Signals, Map<Uint8Array, Int32Array>>();
function nextOpen(s: Signals, open: Uint8Array): Int32Array {
  let per = nexts.get(s);
  if (!per) nexts.set(s, (per = new Map()));
  let out = per.get(open);
  if (out) return out;
  out = new Int32Array(open.length + 1);
  out[open.length] = open.length;
  for (let i = open.length - 1; i >= 0; i--) out[i] = open[i]! & (s.long[i]! | s.short[i]!) ? i : out[i + 1]!;
  per.set(open, out);
  return out;
}

export type Book = (bar: number, opened: number, side: number, gross: number, cost: number, paid: number) => void;

/** One position at a time, 1% of a fixed capital at risk and three times the capital at most; the stops are touched inside the candles. */
export function play(b: Bars, s: Signals, open: Uint8Array, stop: number, trail: number, way: number, book: Book): void {
  const { o, h, l, c, atr, live, way: slope, n } = b;
  const { long, short, leaveLong, leaveShort } = s;
  const next = nextOpen(s, open);
  let side = 0;
  let want = 0;
  let leave = false;
  let opened = 0;
  let level = 0;
  let best = 0;
  let units = 0;
  let entry = 0;
  const close = (j: number, price: number, cost: number) => {
    const paid = side > 0 ? b.paidLong : b.paidShort;
    book(j, opened, side, side * units * (price - entry), units * (entry + price * cost) * b.cost, units * entry * (paid[j]! - paid[opened]!));
    side = 0;
  };
  for (let j = 1; j < n; j++) {
    if (side === 0 && want === 0) {
      j = next[j]!;
      if (j >= n) break;
    }
    const i = j - 1;
    if (side !== 0 && (leave || live[i] === 0)) close(j, o[j]!, 1);
    if (want !== 0 && side === 0) {
      const distance = stop * atr[i]!;
      units = Math.min(3, (0.01 * c[i]!) / distance) / c[i]!;
      side = want;
      level = c[i]! - want * distance;
      best = 0;
      entry = o[j]!;
      opened = j;
    }
    if (side !== 0) {
      if (trail > 0 && best > 0) {
        const moved = best - side * trail * atr[i]!;
        if (side > 0 ? moved > level : moved < level) level = moved;
      }
      if (side > 0 ? l[j]! <= level : h[j]! >= level) close(j, side > 0 ? Math.min(o[j]!, level) : Math.max(o[j]!, level), 1.5);
      else if (side > 0) best = Math.max(best, h[j]!);
      else best = best === 0 ? l[j]! : Math.min(best, l[j]!);
    }
    const up = long[j] === 1 && (way === 0 || way * slope[j]! > 0);
    const down = short[j] === 1 && (way === 0 || way * slope[j]! < 0);
    leave = (side > 0 && (leaveLong[j] === 1 || down)) || (side < 0 && (leaveShort[j] === 1 || up));
    want = 0;
    if (open[j] === 1 && atr[j]! > 0) want = up && side <= 0 ? 1 : down && side >= 0 ? -1 : 0;
  }
}
