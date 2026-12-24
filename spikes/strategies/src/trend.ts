import { Book } from './book.ts';
import { dateOf, DAYS, median, sideCost, trades, volatility, window, type Coin } from './panel.ts';
import type { Daily } from './stats.ts';

/** Candidate B: nine daily breakouts of different length, averaged, on the most traded coins of each month. */
export interface TrendOptions {
  windows: readonly number[];
  universe: number;
  short: boolean;
  volatilityDays: number;
  costs: number;
  /** Only this coin, with the whole capital. */
  only?: string;
  listed?: ReadonlyMap<string, number>;
  skip?: ReadonlySet<string>;
  /** Day from which the profit of each coin is counted. */
  countFrom?: number;
}

export const WINDOWS = [5, 10, 20, 30, 60, 90, 150, 250, 360] as const;
export const MAIN: TrendOptions = { windows: WINDOWS, universe: 20, short: false, volatilityDays: 90, costs: 1 };

/** The average position (−1 to 1) of the models at each close; `closes` may start before the panel. */
export function signals(closes: readonly number[], windows: readonly number[], short: boolean): Float64Array {
  const out = new Float64Array(closes.length);
  for (const n of windows) {
    let [position, stop] = [0, 0];
    for (let i = n - 1; i < closes.length; i++) {
      let [top, bottom] = [-Infinity, Infinity];
      for (let k = i - n + 1; k <= i; k++) {
        top = Math.max(top, closes[k]!);
        bottom = Math.min(bottom, closes[k]!);
      }
      const close = closes[i]!;
      const middle = (top + bottom) / 2;
      if (position === 1 && close <= stop) position = 0;
      if (position === -1 && close >= stop) position = 0;
      if (position !== 1 && close >= top) [position, stop] = [1, middle];
      else if (short && position !== -1 && close <= bottom) [position, stop] = [-1, middle];
      else if (position === 1) stop = Math.max(stop, middle);
      else if (position === -1) stop = Math.min(stop, middle);
      out[i]! += position / windows.length;
    }
  }
  return out;
}

function universe(coins: ReadonlyMap<string, Coin>, i: number, o: TrendOptions): Coin[] {
  if (o.only) return trades(coins.get(o.only)!, i) ? [coins.get(o.only)!] : [];
  const out: [Coin, number][] = [];
  for (const coin of coins.values()) {
    if (o.skip?.has(coin.symbol) || i - coin.first < 365 || !trades(coin, i)) continue;
    if (o.listed && !(i >= (o.listed.get(coin.symbol) ?? Infinity))) continue;
    const volume = median(window(coin.volume, i, 30));
    if (volume >= 2e6) out.push([coin, volume]);
  }
  return out.sort((a, b) => b[1] - a[1]).slice(0, o.universe).map(([c]) => c);
}

function stale(coin: Coin, i: number): boolean {
  if (median(window(coin.volume, i, 30)) < 1e6) return true;
  const moves: number[] = [];
  for (let k = i - 30; k < i; k++) moves.push(Math.abs(coin.close[k]! / coin.close[k - 1]! - 1));
  return median(moves) < 0.005;
}

export interface TrendResult {
  series: Daily;
  book: Book;
  byCoin: Map<string, number>;
  /** Position changes caused by a signal (not by volatility). */
  changes: number;
  exposure: number;
  months: number[];
}

/** `before` gives closes older than the panel (spot) to warm up a single coin. */
export function trend(coins: ReadonlyMap<string, Coin>, o: TrendOptions, before: readonly number[] = []): TrendResult {
  const book = new Book(1000);
  const cache = new Map<string, Float64Array>();
  const signal = (coin: Coin, i: number): number => {
    let s = cache.get(coin.symbol);
    if (!s) {
      const own = Array.from(coin.close.subarray(coin.first, coin.last + 1));
      for (let k = 1; k < own.length; k++) if (Number.isNaN(own[k]!)) own[k] = own[k - 1]!;
      s = signals([...before, ...own], o.windows, o.short).subarray(before.length);
      cache.set(coin.symbol, s);
    }
    return s[i - 1 - coin.first] ?? 0;
  };
  const result: TrendResult = { series: [], book, byCoin: new Map(), changes: 0, exposure: 0, months: [] };
  const applied = new Map<string, number>();
  const bps = (symbol: string) => sideCost(symbol) * o.costs;
  let members: Coin[] = [];
  let equity = 1000;
  const start = o.only ? coins.get(o.only)!.first + (before.length >= 360 ? 1 : 360) : 366;
  const slots = o.only ? 1 : o.universe;
  const close = (symbol: string, at: number) => {
    book.trade(symbol, -(book.units.get(symbol) ?? 0), at, bps(symbol));
    applied.delete(symbol);
  };
  for (let i = start; i < DAYS; i++) {
    if (new Date(dateOf(i)).getUTCDate() === 1 || i === start) {
      members = universe(coins, i, o);
      result.months.push(members.length);
    }
    members = members.filter((c) => trades(c, i) && (o.only || !stale(c, i)));
    const held = new Set(members.map((c) => c.symbol));
    for (const symbol of [...book.units.keys()]) if (!held.has(symbol)) close(symbol, coins.get(symbol)!.open[i]!);
    for (const coin of members) {
      const s = signal(coin, i);
      const vol = volatilityOf(coin, i, o, before) * Math.sqrt(365);
      if (!(vol > 0)) continue;
      const price = coin.open[i]!;
      const target = (s * Math.min(0.25 / vol, 2)) / slots;
      const actual = ((book.units.get(coin.symbol) ?? 0) * price) / equity;
      const changed = Math.abs(s - (applied.get(coin.symbol) ?? 0)) > 1e-9;
      const drifted = target !== 0 && Math.abs(actual / target - 1) > 0.2;
      if (!changed && !drifted) continue;
      if (changed) result.changes += 1;
      book.trade(coin.symbol, (target * equity) / price - (book.units.get(coin.symbol) ?? 0), price, bps(coin.symbol));
      applied.set(coin.symbol, s);
    }
    let gross = 0;
    for (const [symbol, units] of [...book.units]) {
      const coin = coins.get(symbol)!;
      const rate = coin.funding[i] || 0;
      book.pay(symbol, rate, coin.open[i]!);
      gross += Math.abs(units * coin.open[i]!);
      const gain = units * (coin.close[i]! - coin.open[i]!) - units * coin.open[i]! * rate;
      if (i >= (o.countFrom ?? 0)) result.byCoin.set(symbol, (result.byCoin.get(symbol) ?? 0) + gain / equity);
      if (!trades(coin, i + 1)) close(symbol, coin.close[i]!);
    }
    result.exposure += gross / equity;
    const now = book.equity((symbol) => coins.get(symbol)!.close[i]!);
    result.series.push([dateOf(i), now / equity - 1]);
    book.endDay(dateOf(i), equity);
    equity = now;
  }
  result.exposure /= result.series.length;
  return result;
}

/** Volatility of a coin, or of its spot history while the perp is too young (single-coin runs). */
function volatilityOf(coin: Coin, i: number, o: TrendOptions, before: readonly number[]): number {
  const own = volatility(coin, i, o.volatilityDays);
  if (!Number.isNaN(own) || before.length < o.volatilityDays) return own;
  const closes = [...before, ...coin.close.subarray(coin.first, i)].slice(-o.volatilityDays - 1);
  const r = closes.slice(1).map((c, k) => c / closes[k]! - 1);
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
}
