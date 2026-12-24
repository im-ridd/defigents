import { Book } from './book.ts';
import { dateOf, DAYS, median, sideCost, trades, volatility, window, type Coin } from './panel.ts';
import type { Daily } from './stats.ts';

/** Candidate A: long the coins with the lowest funding, short those with the highest, set again every week. */
export interface CarryOptions {
  /** Days of funding averaged, days between rebalances (1, 7 or whole weeks), weekday of the rebalance (1 = Monday). */
  signal: number;
  every: number;
  weekday: number;
  universe: number;
  /** Share of the universe on each side. */
  share: number;
  equalWeights?: boolean;
  /** Share of the capital on each side, long and short; the source uses a half. */
  perSide?: number;
  costs: number;
  minAge: number;
  minVolume: number;
  /** Only these coins from the given day on (coins listed on Hyperliquid). */
  listed?: ReadonlyMap<string, number>;
  skip?: ReadonlySet<string>;
  /** Day from which the profit of each coin is counted. */
  countFrom?: number;
  /** First day of the run (index of the panel). */
  start?: number;
  /** Not in the source: closes a position that moves this much against it after a rebalance (0.5 = 50%). */
  stop?: number;
  /** Not in the source: the smallest order, as a share of the capital; smaller changes are left for another week. */
  minOrder?: number;
  /** Fewest eligible coins to trade; 15 when left out. */
  least?: number;
  /** Not in the source: replaces the funding as the score; a coin whose score is NaN is not eligible. */
  score?: (coin: Coin, i: number) => number;
}

export const MAIN: CarryOptions = { signal: 7, every: 7, weekday: 1, universe: 32, share: 1 / 3, costs: 1, minAge: 60, minVolume: 5e6 };

/**
 * What the document proposes for the paper trial, written after the results: a stop on each coin (the app always asks for
 * one), no order under 10 USDC with 1,000 of capital, and 40% a side, which brings the deepest fall back under 25%.
 */
export const PAPER: CarryOptions = { ...MAIN, stop: 0.5, minOrder: 0.01, perSide: 0.4 };

export interface CarryResult {
  series: Daily;
  book: Book;
  /** Profit of each coin on the equity of its day, price and funding, before costs. */
  byCoin: Map<string, number>;
  price: number;
  funding: number;
  rebalances: number;
  orders: number[];
  size: number[];
  stops: number;
  /** Coins chosen while a day of their funding is unknown. */
  missing: number;
  /** Share of the profit made by the long and by the short side, before costs. */
  sides: { long: number; short: number };
}

const LEAST = 15;

export function eligible(coins: ReadonlyMap<string, Coin>, i: number, o: CarryOptions): Coin[] {
  const out: [Coin, number][] = [];
  for (const coin of coins.values()) {
    if (o.skip?.has(coin.symbol) || i - coin.first < o.minAge || !trades(coin, i) || !trades(coin, i - 1)) continue;
    if (o.listed && !(i >= (o.listed.get(coin.symbol) ?? Infinity))) continue;
    if (o.score && Number.isNaN(o.score(coin, i))) continue;
    const volume = median(window(coin.volume, i, 30));
    if (volume >= o.minVolume) out.push([coin, volume]);
  }
  return out.sort((a, b) => b[1] - a[1]).slice(0, o.universe).map(([c]) => c);
}

export function targets(coins: Coin[], i: number, o: CarryOptions): Map<string, number> {
  const ranked = coins
    .map((coin) => ({ coin, rate: o.score?.(coin, i) ?? window(coin.funding, i, o.signal).reduce((s, x) => s + x, 0), vol: volatility(coin, i, 30) }))
    .filter((c) => c.vol > 0)
    .sort((a, b) => a.rate - b.rate);
  const n = Math.floor(ranked.length * o.share);
  const out = new Map<string, number>();
  for (const [side, group] of [[1, ranked.slice(0, n)], [-1, ranked.slice(-n)]] as const) {
    const weights = group.map((c) => (o.equalWeights ? 1 : 1 / c.vol));
    const sum = weights.reduce((s, w) => s + w, 0);
    group.forEach((c, k) => out.set(c.coin.symbol, (side * (o.perSide ?? 0.5) * weights[k]!) / sum));
  }
  return out;
}

/** The price of the stop when the day touches it, 1% worse than the level (or than the open, after a gap). */
function stopped(coin: Coin, i: number, side: number, entry: number, distance: number): number | undefined {
  const level = entry * (1 - side * distance);
  const worst = side > 0 ? coin.low[i]! : coin.high[i]!;
  if ((worst - level) * side > 0) return undefined;
  const open = coin.open[i]!;
  return ((open - level) * side < 0 ? open : level) * (1 - side * 0.01);
}

export function carry(coins: ReadonlyMap<string, Coin>, o: CarryOptions): CarryResult {
  const book = new Book(1000);
  const result: CarryResult = { series: [], book, byCoin: new Map(), price: 0, funding: 0, rebalances: 0, orders: [], size: [], stops: 0, missing: 0, sides: { long: 0, short: 0 } };
  const entry = new Map<string, number>();
  const bps = (symbol: string) => sideCost(symbol) * o.costs;
  let before = 1000;
  let started = false;
  for (let i = o.start ?? 60; i < DAYS; i++) {
    const at = (column: 'open' | 'close') => (symbol: string) => coins.get(symbol)![column][i]!;
    const weekday = new Date(dateOf(i)).getUTCDay();
    if (o.every === 1 || (weekday === o.weekday % 7 && Math.floor(i / 7) % Math.max(1, o.every / 7) === 0)) {
      const chosen = eligible(coins, i, o);
      if (chosen.length >= (o.least ?? LEAST)) {
        started = true;
        const equity = book.equity(at('open'));
        const wanted = new Map([...targets(chosen, i, o)].map(([s, w]) => [s, w * equity]));
        for (const [symbol, value] of o.minOrder === undefined ? [] : [...wanted]) {
          const held = (book.units.get(symbol) ?? 0) * at('open')(symbol);
          if (Math.abs(value - held) >= o.minOrder! * equity) continue;
          if (held === 0) wanted.delete(symbol);
          else wanted.set(symbol, held);
        }
        const fills = book.fills;
        book.rebalance(wanted, at('open'), bps);
        for (const symbol of wanted.keys()) entry.set(symbol, at('open')(symbol));
        result.rebalances += 1;
        result.orders.push(book.fills - fills);
        result.size.push(wanted.size);
        result.missing += [...wanted.keys()].filter((s) => coins.get(s)!.funding.subarray(i - o.signal, i).some(Number.isNaN)).length;
      }
    }
    if (!started) continue;
    for (const [symbol, units] of [...book.units]) {
      const coin = coins.get(symbol)!;
      const rate = coin.funding[i] || 0;
      const out = o.stop === undefined ? undefined : stopped(coin, i, Math.sign(units), entry.get(symbol)!, o.stop);
      const move = units * ((out ?? coin.close[i]!) - coin.open[i]!);
      const paid = units * coin.open[i]! * rate;
      book.pay(symbol, rate, coin.open[i]!);
      result.sides[units > 0 ? 'long' : 'short'] += (move - paid) / before;
      result.price += move / before;
      result.funding -= paid / before;
      if (i >= (o.countFrom ?? 0)) result.byCoin.set(symbol, (result.byCoin.get(symbol) ?? 0) + (move - paid) / before);
      if (out !== undefined) {
        book.trade(symbol, -units, out, bps(symbol));
        result.stops += 1;
      } else if (i === coin.last || !trades(coin, i + 1)) book.trade(symbol, -units, coin.close[i]!, bps(symbol));
    }
    const equity = book.equity(at('close'));
    result.series.push([dateOf(i), equity / before - 1]);
    book.endDay(dateOf(i), before);
    before = equity;
  }
  return result;
}
