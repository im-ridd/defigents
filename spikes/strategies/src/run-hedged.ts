import { readFileSync } from 'node:fs';
import { Book } from './book.ts';
import { judgeIdea } from './idea.ts';
import { candles, costOf, fundingOf, HOUR, type Run } from './market.ts';
import { dateOf, DAYS, indexOf, loadPanel, median, sideCost, trades, window, type Coin } from './panel.ts';
import { average } from './report.ts';
import { hyperliquidPanel, twins } from './run-hyperliquid.ts';
import { DAY, line, mean, pct, std, type Daily } from './stats.ts';
import { beforeUnlocks, onBinance, today, type Closed, type ShortOptions } from './unlocks.ts';

/**
 * Second round, the ideas that hold several positions at once: `node src/run-hedged.ts H|I|Q|X`.
 * H spot against perp, I the same coin on two venues, Q a basket put back in equal parts, X shorts before the unlocks.
 */
const isMonday = (i: number) => new Date(dateOf(i)).getUTCDay() === 1;
const isFirst = (i: number) => new Date(dateOf(i)).getUTCDate() === 1;
const week = (coin: Coin, i: number) => window(coin.funding, i, 7).reduce((s, x) => s + x, 0);

/** Closes the day of a book: the return on the capital of the day before. */
function closer(book: Book): { series: Daily; end: (t: number, price: (market: string) => number) => void } {
  const series: Daily = [];
  let before = book.cash;
  return {
    series,
    end: (t, price) => {
      const equity = book.equity(price);
      series.push([t, equity / before - 1]);
      book.endDay(t, before);
      before = equity;
    },
  };
}

// H: a share of the capital buys the coin, the rest backs a short perp of the same size; put back in line every month.
interface Spot {
  share: number;
  /** Open only while the funding of the last seven days is positive. */
  paid?: boolean;
  k?: number;
}
const UPKEEP = 0.03;
const liquidated: string[] = [];
function cashAndCarry(coin: string, { share, paid = false, k = 1 }: Spot): Run {
  const perp = candles(coin, DAY);
  const spot = new Map<number, number>(JSON.parse(readFileSync(new URL(`../output/majors/${coin}-funding.json`, import.meta.url), 'utf8')).spot);
  const funding = fundingOf(coin);
  const rate = (t: number) => Array.from({ length: 24 }, (_, h) => funding.get(t + h * HOUR) ?? 0).reduce((s, x) => s + x, 0);
  const book = new Book(1000);
  const { series, end } = closer(book);
  let last = 0;
  let inside = false;
  for (const [i, bar] of perp.entries()) {
    const [open, close] = [spot.get(bar.t - DAY), spot.get(bar.t)];
    if (i < 8 || !open || !close) continue;
    const price = (at: 'o' | 'c') => (market: string) => (market === 'spot' ? (at === 'o' ? open : close) : bar[at]);
    const wanted = !paid || [1, 2, 3, 4, 5, 6, 7].reduce((s, d) => s + rate(bar.t - d * DAY), 0) > 0;
    const first = new Date(bar.t).getUTCDate() === 1;
    if (first || last === 0 || (paid && wanted !== inside)) {
      const value = wanted ? share * book.equity(price('o')) : 0;
      book.rebalance(new Map([['spot', value], ['perp', -value]]), price('o'), (m) => (m === 'spot' ? 8.5 : costOf(coin)) * k);
      inside = wanted;
      last = i;
    }
    const units = book.units.get('perp') ?? 0;
    if (units !== 0) {
      book.pay('perp', rate(bar.t), bar.o);
      // The margin of the short is what is not in the coin: under 3% of the position the venue takes it all.
      if (book.cash + units * bar.h * (1 + UPKEEP) < 0) {
        liquidated.push(`${coin} ${share} ${new Date(bar.t).toISOString().slice(0, 10)}`);
        book.trade('perp', -units, -book.cash / units, 0);
        book.trade('spot', -book.units.get('spot')!, close, 8.5 * k);
        inside = false;
      }
    }
    end(bar.t, price('c'));
  }
  return { series, days: book.days };
}

// I: long where the funding of a coin is lower, short where it is higher.
interface Venues {
  pairs: number;
  leg: number;
  least: number;
  k?: number;
  minVolume?: number;
  skip?: ReadonlySet<string>;
}
const venues = process.argv[2] === 'I' ? { here: hyperliquidPanel(), binance: loadPanel() } : undefined;
function sameCoin({ pairs, leg, least, k = 1, minVolume = 5e6, skip = new Set() }: Venues): Run & { price: number; funding: number; held: number; byCoin: Map<string, number> } {
  const { here, binance } = venues!;
  const twin = twins(binance);
  const book = new Book(1000);
  const { series, end } = closer(book);
  const coinOf = (market: string) => (market.startsWith('H:') ? here : binance).get(market.slice(2))!;
  const cost = (market: string) => sideCost(market.startsWith('H:') ? `${market.slice(2)}USDT` : market.slice(2)) * k;
  const other = new Map<string, string>();
  const byCoin = new Map<string, number>();
  let [held, mondays] = [0, 0];
  for (let i = indexOf('2024-03-01'); i < DAYS; i++) {
    const at = (column: 'open' | 'close') => (market: string) => coinOf(market)[column][i]!;
    if (isMonday(i)) {
      const chosen = [...here.values()]
        .flatMap((coin) => {
          const there = twin(coin.symbol, i);
          if (!there || skip.has(coin.symbol) || i - coin.first < 60 || !trades(coin, i) || !trades(coin, i - 1) || median(window(coin.volume, i, 30)) < minVolume) return [];
          return [{ coin, there, gap: week(coin, i) - week(there, i) }];
        })
        .filter((c) => Math.abs(c.gap) > least)
        .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))
        .slice(0, pairs);
      const value = leg * book.equity(at('open'));
      other.clear();
      const wanted = new Map<string, number>();
      for (const { coin, there, gap } of chosen) {
        const [mine, theirs] = [`H:${coin.symbol}`, `B:${there.symbol}`];
        wanted.set(mine, -Math.sign(gap) * value).set(theirs, Math.sign(gap) * value);
        other.set(mine, theirs).set(theirs, mine);
      }
      book.rebalance(wanted, at('open'), cost);
      [held, mondays] = [held + chosen.length, mondays + 1];
    }
    for (const [market, units] of book.units) {
      const rate = coinOf(market).funding[i] || 0;
      const coin = (market.startsWith('H:') ? market : other.get(market)!).slice(2);
      book.pay(market, rate, at('open')(market));
      byCoin.set(coin, (byCoin.get(coin) ?? 0) + units * (at('close')(market) - at('open')(market) * (1 + rate)));
    }
    for (const market of [...book.units.keys()]) {
      if (trades(coinOf(market), i + 1) || i === DAYS - 1) continue;
      for (const m of [market, other.get(market)!]) book.trade(m, -(book.units.get(m) ?? 0), at('close')(m), cost(m));
    }
    end(dateOf(i), at('close'));
  }
  const funding = -book.days.reduce((s, d) => s + d.funding, 0);
  const costs = book.days.reduce((s, d) => s + d.costs, 0);
  return { series, days: book.days, funding, price: series.reduce((s, [, r]) => s + r, 0) - funding + costs, held: held / mondays, byCoin };
}

// Q: equal parts on the spot market, put back in line now and then.
const coins = process.argv[2] === 'Q' || process.argv[2] === 'X' ? loadPanel() : new Map<string, Coin>();
interface Basket {
  every: 'day' | 'week' | 'month' | 'never';
  /** The coins traded the most, chosen again every month, in place of the five. */
  top?: number;
  from?: string;
  k?: number;
}
const FIVE = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'XRPUSDT', 'SOLUSDT'];
function basket({ every, top, from = '2020-09-15', k = 1 }: Basket, skip = ''): Run {
  const book = new Book(1000);
  const { series, end } = closer(book);
  const start = indexOf(from);
  let set = FIVE.filter((s) => s !== skip);
  for (let i = start; i < DAYS; i++) {
    const at = (column: 'open' | 'close') => (symbol: string) => coins.get(symbol)![column][i]!;
    if (top !== undefined && (i === start || isFirst(i))) {
      set = [...coins.values()]
        .filter((c) => i - c.first >= 60 && trades(c, i) && trades(c, i - 1))
        .map((c) => ({ symbol: c.symbol, volume: median(window(c.volume, i, 30)) }))
        .sort((a, b) => b.volume - a.volume)
        .slice(0, top)
        .map((c) => c.symbol);
    }
    const due = { day: true, week: isMonday(i), month: isFirst(i), never: false }[every];
    if (i === start || due || (top !== undefined && isFirst(i))) {
      const there = set.filter((s) => trades(coins.get(s)!, i));
      const part = book.equity(at('open')) / there.length;
      book.rebalance(new Map(there.map((s) => [s, part])), at('open'), () => 8.5 * k);
    }
    for (const symbol of [...book.units.keys()]) if (!trades(coins.get(symbol)!, i + 1) && i < DAYS - 1) book.trade(symbol, -book.units.get(symbol)!, at('close')(symbol), 8.5 * k);
    end(dateOf(i), at('close'));
  }
  return { series, days: book.days };
}

// X: short the coin in the days before (or after) a large unlock.
const events = process.argv[2] === 'X' ? today(onBinance(coins)) : [];
const shorts = (o: ShortOptions) => beforeUnlocks(coins, events, o);

const bestThree = (byCoin: ReadonlyMap<string, number>) => new Set([...byCoin].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => s));
const ideas: Record<string, () => void> = {
  H: () => {
    const three = (o: Spot) => average(['BTC', 'ETH', 'SOL'].map((c) => cashAndCarry(c, o)));
    judgeIdea({
      letter: 'H', name: 'cash and carry', from: '2024-01-01', main: three({ share: 0.5 }), twice: three({ share: 0.5, k: 2 }),
      neighbours: [['BTC alone', cashAndCarry('BTC', { share: 0.5 })], ['67% and 33%', three({ share: 2 / 3 })], ['only with positive funding', three({ share: 0.5, paid: true })]],
    });
    console.log('shorts closed by the venue:', liquidated.join(', ') || 'none');
  },
  I: () => {
    const base = { pairs: 10, leg: 0.05, least: 0.0017 };
    const main = sameCoin(base);
    const five = sameCoin({ ...base, pairs: 5, leg: 0.1 });
    judgeIdea({
      letter: 'I', name: 'the same coin on two venues', from: '2024-03-01', main, twice: sameCoin({ ...base, k: 2 }),
      neighbours: [['5 coins at 10%', five], ['no threshold', sameCoin({ ...base, least: 0 })], ['threshold 0.34%', sameCoin({ ...base, least: 0.0034 })]],
      without: sameCoin({ ...base, skip: bestThree(main.byCoin) }).series,
    });
    console.log(`coins held ${main.held.toFixed(1)}, prices ${pct(main.price)}, funding ${pct(main.funding)}`);
    const all = sameCoin({ ...base, minVolume: 0 });
    console.log(line('no floor on the volume (a check)', all.series), `prices ${pct(all.price)}, funding ${pct(all.funding)}`);
  },
  Q: () => {
    const main = basket({ every: 'week' });
    judgeIdea({
      letter: 'Q', name: 'basket put back in equal parts', from: '2024-01-01', main, twice: basket({ every: 'week', k: 2 }),
      neighbours: [['every day', basket({ every: 'day' })], ['every month', basket({ every: 'month' })], ['top 10, chosen monthly', basket({ every: 'week', top: 10 })]],
    });
    for (const from of ['2020-09-15', '2024-01-01']) {
      console.log(line(`since ${from}, weekly`, basket({ every: 'week', from }).series));
      console.log(line(`since ${from}, never touched`, basket({ every: 'never', from }).series));
    }
  },
  X: () => {
    const main = shorts({ least: 0.05 });
    const since = shorts({ least: 0.05 }).closed.filter((c) => c.opened >= indexOf('2025-01-01'));
    const late = new Map<string, number>();
    for (const c of since) late.set(c.symbol, (late.get(c.symbol) ?? 0) + c.own + c.cover);
    judgeIdea({
      letter: 'X', name: 'short before the unlocks', from: '2025-01-01', main, twice: shorts({ least: 0.05, k: 2 }),
      neighbours: [
        ['14 days before', shorts({ least: 0.05, before: 14 })], ['the 30 days after', shorts({ least: 0.05, before: 0, after: 30 })],
        ['at least 1%', shorts({ least: 0.01 })], ['at least 10%', shorts({ least: 0.1 })], ['32 coins as cover', shorts({ least: 0.05, hedge: 32 })],
      ],
      without: shorts({ least: 0.05, skip: bestThree(late) }).series,
    });
    const show = (name: string, list: readonly Closed[]) => {
      const net = list.map((c) => c.own + c.cover);
      console.log(`${name}: ${list.length} shorts, coin ${pct(mean(list.map((c) => c.own)))}, with the cover ${pct(mean(net))}, median ${pct(median([...net]))}, t ${((mean(net) / std(net)) * Math.sqrt(net.length)).toFixed(2)}, wins ${pct(net.filter((x) => x > 0).length / net.length, 0)}`);
    };
    show('all', main.closed);
    show('since 2025', since);
    console.log('skipped', main.skipped, '- coins', new Set(main.closed.map((c) => c.symbol)).size);
    if (process.argv[3] === 'list') for (const c of main.closed) console.log(new Date(dateOf(c.opened)).toISOString().slice(0, 10), c.symbol, pct(c.share, 0), pct(c.own), pct(c.cover));
  },
};
ideas[process.argv[2] ?? '']!();
