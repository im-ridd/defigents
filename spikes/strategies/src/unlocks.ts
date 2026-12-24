import { readFileSync } from 'node:fs';
import { Book } from './book.ts';
import type { Run } from './market.ts';
import { dateOf, DAYS, median, sideCost, trades, window, type Coin } from './panel.ts';
import { DAY, type Daily } from './stats.ts';

/** Candidate X: short a coin in the days before (or after) a large unlock, long BTC or a basket for the same value. */
export interface Unlock {
  coin: Coin;
  day: number;
  /** Tokens unlocked on the day over those already in circulation. */
  share: number;
  /** Day when the short opens, if it is not `before` days ahead: the unlock was not public yet. */
  open?: number;
}

export interface ShortOptions {
  /** Days before the unlock when the short opens and days after it when it closes. */
  before?: number;
  after?: number;
  least: number;
  /** Coins on the long side: 1 is BTC, more is that many of the coins traded the most. */
  hedge?: number;
  k?: number;
  skip?: ReadonlySet<string>;
  /** Not in the rules: closes a short whose coin rises this much (0.5 = 50%), 1% worse than the level. */
  stop?: number;
  minVolume?: number;
  /** Share of the capital of each short and how many can be open together. */
  size?: number;
  most?: number;
  btc?: string;
  start?: number;
}

export interface Closed {
  symbol: string;
  opened: number;
  closed: number;
  share: number;
  /** Profit on the value shorted: the coin, the long side, the funding of both. */
  own: number;
  cover: number;
  funding: number;
  stopped: boolean;
}

export interface UnlockRun extends Run {
  closed: Closed[];
  skipped: number;
  byCoin: Map<string, number>;
}

/** Tokens that nobody can sell when they unlock. */
const NOT_SOLD = new Set(['noncirculating', 'burned', 'migration']);
type Event = [number, number, number, string];
interface Plan {
  gecko: string | null;
  symbols: string[];
  events: Event[];
}
const plans = (): Plan[] => JSON.parse(readFileSync(new URL('../output/context/unlocks.json', import.meta.url), 'utf8'));

/** The perps of a ticker: on Binance the cheap ones are sold by the thousand, a reused ticker has two lives. */
export const onBinance = (coins: ReadonlyMap<string, Coin>) => (ticker: string): Coin[] =>
  ['', '1000', '1000000', '1M'].flatMap((n) => [`${n}${ticker.toUpperCase()}USDT`, `${n}${ticker.toUpperCase()}USDT#2`]).flatMap((s) => coins.get(s) ?? []);
export const onHyperliquid = (coins: ReadonlyMap<string, Coin>) => (ticker: string): Coin[] => [ticker, ticker.toUpperCase(), `k${ticker.toUpperCase()}`].flatMap((s) => coins.get(s) ?? []).slice(0, 1);

const dayOf = (t: number) => Math.floor((t - dateOf(0)) / DAY);

/** The schedules as published today. */
export function today(find: (ticker: string) => Coin[]): Unlock[] {
  const out = new Map<string, Unlock>();
  for (const { symbols, events } of plans()) {
    for (const [t, tokens, circulating, category] of events) {
      const i = dayOf(t);
      if (NOT_SOLD.has(category) || circulating <= 0 || i < 60 || i >= DAYS + 30) continue;
      for (const coin of new Set(symbols.flatMap(find))) {
        const known = out.get(`${coin.symbol} ${i}`) ?? { coin, day: i, share: 0 };
        known.share += tokens / circulating;
        out.set(`${coin.symbol} ${i}`, known);
      }
    }
  }
  return [...out.values()];
}

interface Copy {
  date: string;
  /** Whether the copy lists the unlocks of the years ahead: from May 2025 the site shows only the next 30 days. */
  far: boolean;
  plans: { name: string; gecko: string | null; symbol: string | null; circ: number | null; cliffs: [number, number, string | null][] }[];
}
interface Seen {
  day: number;
  far: boolean;
  circ: number;
  /** Tokens by day of unlock. */
  tokens: Map<number, number>;
}
const ARCHIVE = new URL('../output/context/unlocks-archive.json', import.meta.url);

/**
 * The schedules as they were public at the time, from the archived copies of the site: an unlock counts from the first
 * day when the last copy that could show it does show it. Older copies do not say who gets the tokens: that is read
 * from the schedule of today, when it has the same unlock.
 */
export function asKnown(find: (ticker: string) => Coin[], before: number): Unlock[] {
  const copies: Copy[] = JSON.parse(readFileSync(ARCHIVE, 'utf8'));
  const now = plans();
  const tickers = new Map(now.filter((p) => p.gecko).map((p) => [p.gecko!, p.symbols]));
  const idle = new Map<string, boolean>();
  for (const { gecko, events } of now) for (const [t, , , category] of events) idle.set(`${gecko} ${dayOf(t)}`, (idle.get(`${gecko} ${dayOf(t)}`) ?? true) && NOT_SOLD.has(category));
  const seen = new Map<Coin, Seen[]>();
  for (const copy of copies) {
    for (const p of copy.plans) {
      const names = p.symbol ? [p.symbol] : (tickers.get(p.gecko ?? '') ?? []);
      if (!p.circ) continue;
      const tokens = new Map<number, number>();
      for (const [t, amount, category] of p.cliffs) {
        const i = dayOf(t);
        if (!(category ? NOT_SOLD.has(category) : idle.get(`${p.gecko} ${i}`))) tokens.set(i, (tokens.get(i) ?? 0) + amount);
      }
      for (const coin of new Set(names.flatMap(find))) seen.set(coin, [...(seen.get(coin) ?? []), { day: dayOf(Date.parse(copy.date)), far: copy.far, circ: p.circ, tokens }]);
    }
  }
  const out: Unlock[] = [];
  for (const [coin, list] of seen) {
    for (const day of new Set(list.flatMap((s) => [...s.tokens.keys()]))) {
      for (let i = day - before; i < day; i++) {
        const last = list.findLast((s) => s.day < i && (s.far || day - s.day <= 31));
        const amount = last?.tokens.get(day);
        if (!last || !amount) continue;
        out.push({ coin, day, share: amount / last.circ, open: i });
        break;
      }
    }
  }
  return out;
}

/** The coins traded the most on a day, old enough for an average volume. */
export function busiest(coins: ReadonlyMap<string, Coin>, i: number, n: number): Coin[] {
  return [...coins.values()]
    .filter((c) => i - c.first >= 60 && trades(c, i) && trades(c, i - 1))
    .map((c) => ({ c, volume: median(window(c.volume, i, 30)) }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, n)
    .map(({ c }) => c);
}

interface Short {
  coin: Coin;
  opened: number;
  until: number;
  entry: number;
  units: number;
  hedge: Map<string, number>;
  share: number;
  funding: number;
}

export function beforeUnlocks(coins: ReadonlyMap<string, Coin>, events: readonly Unlock[], o: ShortOptions): UnlockRun {
  const { before = 30, after = 0, least, hedge = 1, k = 1, skip = new Set(), stop, minVolume = 5e6, size = 0.05, most = 20, btc = 'BTCUSDT', start = 60 } = o;
  const cost = (symbol: string) => sideCost(symbol === 'BTC' || symbol === 'ETH' ? `${symbol}USDT` : symbol) * k;
  const book = new Book(1000);
  const series: Daily = [];
  const out: UnlockRun = { series, days: book.days, closed: [], skipped: 0, byCoin: new Map() };
  const starts = new Map<number, Unlock[]>();
  for (const u of events) {
    const at = u.open ?? u.day - before;
    if (u.share >= least && !skip.has(u.coin.symbol)) starts.set(at, [...(starts.get(at) ?? []), u]);
  }
  const open = new Map<string, Short>();
  let equity = 1000;
  /** Price of a market, the last one known after a coin stops trading. The long side has names of its own. */
  const price = (market: string, i: number, at: 'open' | 'close') => {
    const c = coins.get(market.replace('hedge ', ''))!;
    return i > c.last ? c.close[c.last]! : c[at][i]!;
  };
  const finish = (s: Short, i: number, at: 'open' | 'close', forced?: number) => {
    const { symbol } = s.coin;
    const exit = forced ?? s.coin[at][i]!;
    book.trade(symbol, s.units, exit, cost(symbol));
    let cover = 0;
    for (const [m, units] of s.hedge) {
      const now = price(m, i, forced === undefined ? at : 'close');
      book.trade(`hedge ${m}`, -Math.min(units, book.units.get(`hedge ${m}`) ?? 0), now, cost(m));
      cover += (units * now) / (s.units * s.entry);
    }
    open.delete(symbol);
    const own = 1 - exit / s.entry;
    out.closed.push({ symbol, opened: s.opened, closed: i, share: s.share, own, cover: cover - 1, funding: s.funding / (s.units * s.entry), stopped: forced !== undefined });
    out.byCoin.set(symbol, (out.byCoin.get(symbol) ?? 0) + own + cover - 1);
  };
  const enter = (u: Unlock, i: number) => {
    const value = equity * size;
    const entry = u.coin.open[i]!;
    const cover = hedge === 1 ? [coins.get(btc)!] : busiest(coins, i, hedge);
    book.trade(u.coin.symbol, -value / entry, entry, cost(u.coin.symbol));
    const parts = new Map(cover.map((c) => [c.symbol, value / cover.length / c.open[i]!]));
    for (const [m, units] of parts) book.trade(`hedge ${m}`, units, coins.get(m)!.open[i]!, cost(m));
    open.set(u.coin.symbol, { coin: u.coin, opened: i, until: u.day + after, entry, units: value / entry, hedge: parts, share: u.share, funding: 0 });
  };
  for (let i = start; i < DAYS; i++) {
    for (const s of [...open.values()]) if (s.until <= i) finish(s, i, 'open');
    const due = (starts.get(i) ?? []).filter((u) => trades(u.coin, i) && trades(u.coin, i - 1) && i - u.coin.first >= 30 && median(window(u.coin.volume, i, 30)) >= minVolume);
    for (const u of due.sort((a, b) => b.share - a.share)) {
      const known = open.get(u.coin.symbol);
      if (known) known.until = Math.max(known.until, u.day + after);
      else if (open.size >= most) out.skipped += 1;
      else enter(u, i);
    }
    for (const s of open.values()) {
      s.funding += s.units * s.coin.open[i]! * (s.coin.funding[i] || 0);
      for (const [m, units] of s.hedge) s.funding -= units * price(m, i, 'open') * (coins.get(m)!.funding[i] || 0);
    }
    for (const market of book.units.keys()) book.pay(market, coins.get(market.replace('hedge ', ''))!.funding[i] || 0, price(market, i, 'open'));
    for (const s of [...open.values()]) {
      const level = stop === undefined ? Infinity : s.entry * (1 + stop);
      if (s.coin.high[i]! >= level) finish(s, i, 'close', Math.max(level, s.coin.open[i]!) * 1.01);
      else if (!trades(s.coin, i + 1) && i < DAYS - 1) finish(s, i, 'close');
    }
    const now = book.equity((m) => price(m, i, 'close'));
    series.push([dateOf(i), now / equity - 1]);
    book.endDay(dateOf(i), equity);
    equity = now;
  }
  return out;
}
