import { Book } from './book.ts';
import { dateOf, DAYS, indexOf, sideCost, trades, type Coin } from './panel.ts';
import type { Daily } from './stats.ts';

/** Candidate D: short every new perp at its first daily close, long BTC for the same value, out after some days. */
export interface ListingOptions {
  hold: number;
  /** Daily close of the entry: 0 is the first one. */
  entry: number;
  hedge: boolean;
  /** Closes the short at this loss (0.5 = the coin is up 50%); none in the source. */
  stop?: number;
  share: number;
  most: number;
  bps: number;
  costs: number;
  from: number;
}

export const MAIN: ListingOptions = { hold: 7, entry: 0, hedge: true, share: 0.05, most: 10, bps: 15, costs: 1, from: indexOf('2021-01-01') };

export interface Short {
  symbol: string;
  opened: number;
  closed: number;
  /** Result of the pair on the value shorted: the coin, its funding, and with the hedge and the costs. */
  coin: number;
  funding: number;
  net: number;
  stopped: boolean;
}

export interface ListingResult {
  series: Daily;
  shorts: Short[];
  skipped: number;
  book: Book;
}

interface Open {
  coin: Coin;
  units: number;
  hedge: number;
  price: number;
  btc: number;
  opened: number;
  funding: number;
  hedged: number;
}

export function listings(coins: ReadonlyMap<string, Coin>, btcSymbol: string, o: ListingOptions): ListingResult {
  const btc = coins.get(btcSymbol)!;
  const book = new Book(1000);
  const result: ListingResult = { series: [], shorts: [], skipped: 0, book };
  const starts = new Map<number, Coin[]>();
  for (const coin of coins.values()) {
    const at = coin.first + o.entry;
    if (coin.symbol === btcSymbol || coin.first < o.from || at > coin.last) continue;
    starts.set(at, [...(starts.get(at) ?? []), coin]);
  }
  const open: Open[] = [];
  let equity = 1000;
  const coinBps = o.bps * o.costs;
  const btcBps = sideCost('BTCUSDT') * o.costs;
  const finish = (p: Open, i: number, price: number, stopped: boolean) => {
    open.splice(open.indexOf(p), 1);
    book.trade(p.coin.symbol, p.units, price, coinBps);
    if (p.hedge > 0) book.trade(btcSymbol, -p.hedge, btc.close[i]!, btcBps);
    const value = p.units * p.price;
    const own = 1 - price / p.price;
    const cover = p.hedge > 0 ? btc.close[i]! / p.btc - 1 - p.hedged : 0;
    const costs = (coinBps * (1 + price / p.price) + (p.hedge > 0 ? btcBps * 2 : 0)) / 10_000;
    result.shorts.push({ symbol: p.coin.symbol, opened: p.opened, closed: i, coin: own, funding: p.funding / value, net: own + p.funding / value + cover - costs, stopped });
  };
  for (let i = o.from; i < DAYS; i++) {
    for (const p of [...open]) {
      const rate = p.coin.funding[i] || 0;
      book.pay(p.coin.symbol, rate, p.coin.open[i]!);
      p.funding += p.units * p.coin.open[i]! * rate;
      if (p.hedge > 0) p.hedged += btc.funding[i] || 0;
      const level = o.stop === undefined ? Infinity : p.price * (1 + o.stop);
      if (p.coin.high[i]! >= level) finish(p, i, Math.max(level, p.coin.open[i]!) * 1.01, true);
      else if (i - p.opened >= o.hold || !trades(p.coin, i + 1)) finish(p, i, p.coin.close[i]!, false);
    }
    book.pay(btcSymbol, btc.funding[i] || 0, btc.open[i]!);
    // Enough days must be left to see the result.
    for (const coin of i + o.hold < DAYS ? (starts.get(i) ?? []) : []) {
      if (open.length >= o.most) {
        result.skipped += 1;
        continue;
      }
      const price = coin.close[i]!;
      const units = (equity * o.share) / price;
      const hedge = o.hedge ? (equity * o.share) / btc.close[i]! : 0;
      book.trade(coin.symbol, -units, price, coinBps);
      if (hedge > 0) book.trade(btcSymbol, hedge, btc.close[i]!, btcBps);
      open.push({ coin, units, hedge, price, btc: btc.close[i]!, opened: i, funding: 0, hedged: 0 });
    }
    const now = book.equity((symbol) => coins.get(symbol)!.close[i]!);
    result.series.push([dateOf(i), now / equity - 1]);
    book.endDay(dateOf(i), equity);
    equity = now;
  }
  return result;
}
