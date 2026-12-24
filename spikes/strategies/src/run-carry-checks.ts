import { readFileSync } from 'node:fs';
import type { DayLog } from './book.ts';
import { carry, MAIN, type CarryOptions } from './carry.ts';
import { dateOf, DAYS, indexOf, loadPanel, median, trades, volatility, window, type Coin } from './panel.ts';
import { btcPhases } from './report.ts';
import { hyperliquidPanel, twins } from './run-hyperliquid.ts';
import { between, correlation, day, figures, line, mean, pct, std, type Daily } from './stats.ts';

/**
 * Candidate A, the smaller questions behind the figures of the document; all of them asked after the verdict.
 * `node src/run-carry-checks.ts ties|market|weights|ranking|venues|phases` (the last one after `run-paper.ts`)
 */
const PUBLISHED = day('2024-01-01');
const START = indexOf('2024-01-01');
const binance = loadPanel();
const sum = (v: readonly number[]) => v.reduce((s, x) => s + x, 0);
const week = (coin: Coin, i: number) => sum(window(coin.funding, i, MAIN.signal));
const isMonday = (i: number) => new Date(dateOf(i)).getUTCDay() === 1;
const quantile = (v: readonly number[], p: number) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))]!;

/** The coins the strategy looks at on a day: old and traded enough, the first 32 by volume. */
function chosen(coins: ReadonlyMap<string, Coin>, i: number, also: (coin: Coin) => boolean = () => true): Coin[] {
  return [...coins.values()]
    .filter((c) => i - c.first >= MAIN.minAge && trades(c, i) && trades(c, i - 1) && also(c))
    .map((coin) => ({ coin, volume: median(window(coin.volume, i, 30)) }))
    .filter((c) => c.volume >= MAIN.minVolume)
    .sort((a, b) => b.volume - a.volume)
    .slice(0, MAIN.universe)
    .map((c) => c.coin);
}

/** Many coins sit at the same base funding: does their order inside the tie matter? */
function ties(): void {
  const score = (coin: Coin, i: number) => week(coin, i) + Math.random() * 1e-8;
  for (const [name, o] of [['no stop', {}], ['stop 50%', { stop: 0.5 }]] as const) {
    const runs = Array.from({ length: 40 }, () => carry(binance, { ...MAIN, score, ...o }).series);
    for (const [when, from] of [['all', 0], ['after', PUBLISHED]] as const) {
      const all = runs.map((s) => figures(between(s, from)));
      const [annual, falls, sharpe] = [all.map((f) => f.annual), all.map((f) => f.drawdown), all.map((f) => f.sharpe)];
      console.log(`${name}, ${when}: 40 random orders, a year ${pct(Math.min(...annual))} to ${pct(Math.max(...annual))}, mean ${pct(mean(annual))}; Sharpe ${mean(sharpe).toFixed(2)} ± ${std(sharpe).toFixed(2)}; deepest fall ${pct(-Math.min(...falls))} to ${pct(-Math.max(...falls))}, middle ${pct(-quantile(falls, 0.5))}`);
    }
  }
}

/** Is it really neutral? Against BTC and against the same 32 coins held with equal weights; quarters above zero. */
function market(): void {
  const { series } = carry(binance, MAIN);
  const btcCoin = binance.get('BTCUSDT')!;
  const [basket, btc]: [Daily, Daily] = [[], []];
  let members: Coin[] = [];
  for (let i = indexOf('2020-05-01'); i < DAYS; i++) {
    if (isMonday(i)) members = chosen(binance, i);
    const live = members.filter((c) => trades(c, i) && trades(c, i - 1));
    if (live.length === 0) continue;
    basket.push([dateOf(i), mean(live.map((c) => c.close[i]! / c.close[i - 1]! - 1))]);
    btc.push([dateOf(i), btcCoin.close[i]! / btcCoin.close[i - 1]! - 1]);
  }
  for (const [name, from] of [['all', 0], ['after', PUBLISHED]] as const) {
    const s = between(series, from);
    console.log(`${name}: weekly correlation with BTC ${correlation(s, btc).toFixed(2)}, with the 32 coins ${correlation(s, basket).toFixed(2)}`);
  }
  console.log(line('the 32 coins, after', between(basket, PUBLISHED)));
  const quarters = Map.groupBy(series, ([t]) => `${new Date(t).getUTCFullYear()}Q${Math.floor(new Date(t).getUTCMonth() / 3) + 1}`);
  const totals = [...quarters].map(([q, s]) => [q, figures(s).total] as const);
  console.log(totals.map(([q, x]) => `${q} ${pct(x, 0)}`).join('  '), `| above zero ${totals.filter(([, x]) => x > 0).length} of ${totals.length}`);
}

/** How much one coin weighs, how many coins it takes, and what funding the chosen ones pay. */
function weights(): void {
  const [all, paid]: [number[], Record<'long' | 'short', number[]>] = [[], { long: [], short: [] }];
  const names = new Set<string>();
  for (let i = START; i < DAYS; i++) {
    if (!isMonday(i)) continue;
    const ranked = chosen(binance, i)
      .map((c) => ({ name: c.symbol, rate: week(c, i), vol: volatility(c, i, 30) }))
      .filter((c) => c.vol > 0)
      .sort((a, b) => a.rate - b.rate);
    const n = Math.floor(ranked.length * MAIN.share);
    for (const [side, group] of [['long', ranked.slice(0, n)], ['short', ranked.slice(-n)]] as const) {
      const total = sum(group.map((c) => 1 / c.vol));
      for (const c of group) {
        all.push(0.5 / c.vol / total);
        names.add(c.name);
      }
      paid[side].push((side === 'long' ? -1 : 1) * mean(group.map((c) => c.rate)) * 52);
    }
  }
  console.log(`since 2024: weight of a position, half ${pct(quantile(all, 0.5))}, 95% under ${pct(quantile(all, 0.95))}, largest ${pct(Math.max(...all))}; different coins ${names.size}`);
  console.log(`funding a year received at the moment of the choice, middle week: long side ${pct(quantile(paid.long, 0.5))}, short side ${pct(quantile(paid.short, 0.5))}`);
}

/** Does the funding of Hyperliquid say the same as that of Binance, and which one comes before the prices? */
function ranking(): void {
  const hl = hyperliquidPanel();
  const twin = twins(binance);
  const rank = (v: readonly number[]) => {
    const order = v.map((x, k) => [x, k] as const).sort((a, b) => a[0] - b[0]);
    const out = new Array<number>(v.length);
    order.forEach(([, k], place) => (out[k] = place));
    return out;
  };
  const agreement = (a: readonly number[], b: readonly number[]) => {
    const [x, y] = [rank(a), rank(b)];
    const m = mean(x);
    return sum(x.map((v, k) => (v - m) * (y[k]! - m))) / sum(x.map((v) => (v - m) ** 2));
  };
  const t = (v: readonly number[]) => ((mean(v) / std(v)) * Math.sqrt(v.length)).toFixed(2);
  const weeks: { same: number; own: number; other: number }[] = [];
  for (let i = START; i + 6 < DAYS; i++) {
    const coins = isMonday(i) ? chosen(hl, i, (c) => twin(c.symbol, i) !== undefined) : [];
    if (coins.length < 15) continue;
    const [own, other] = [coins.map((c) => week(c, i)), coins.map((c) => week(twin(c.symbol, i)!, i))];
    const next = coins.map((c) => (trades(c, i + 6) ? c.close[i + 6]! / c.open[i]! - 1 : 0));
    weeks.push({ same: agreement(own, other), own: agreement(own, next), other: agreement(other, next) });
  }
  const [own, other] = [weeks.map((w) => w.own), weeks.map((w) => w.other)];
  console.log(`${weeks.length} weeks; the two rankings agree ${mean(weeks.map((w) => w.same)).toFixed(2)}`);
  console.log(`rank correlation with the prices of the next week: Hyperliquid's funding ${mean(own).toFixed(3)} (t ${t(own)}), Binance's ${mean(other).toFixed(3)} (t ${t(other)}), difference t ${t(own.map((x, k) => x - other[k]!))}`);
}

/** What changes between the two venues: the coins, the prices, or the funding used for the ranking. */
function venues(): void {
  const hl = hyperliquidPanel();
  const twin = twins(binance);
  const symbolOf = (coin: string) => `${coin.replace(/^k(?=[A-Z])/, '1000')}USDT`;
  const there = new Map([...hl].flatMap(([coin, c]) => [`${symbolOf(coin)}#2`, symbolOf(coin)].map((s) => [s, c] as const)));
  const listed = new Map([...there].map(([symbol, c]) => [symbol, c.first]));
  const own = (coin: Coin, i: number) => {
    const c = there.get(coin.symbol);
    return c && i - c.first >= MAIN.signal ? week(c, i) : NaN;
  };
  const other = (coin: Coin, i: number) => {
    const c = twin(coin.symbol, i);
    return c ? week(c, i) : NaN;
  };
  const show = (name: string, coins: ReadonlyMap<string, Coin>, o: Partial<CarryOptions>) => {
    const { series } = carry(coins, { ...MAIN, start: START, ...o });
    const years = [2024, 2025, 2026].map((y) => pct(figures(between(series, day(`${y}-01-01`), day(`${y + 1}-01-01`))).total, 0));
    console.log(line(name, series), years.join(' '));
  };
  show('Binance prices, all its coins', binance, {});
  show('Binance prices, coins also on HL', binance, { listed });
  show('   as above, ranked by HL funding', binance, { listed, score: own });
  show('HL prices, ranked by Binance', hl, { score: other });
  show('HL prices, ranked by HL', hl, { score: (coin, i) => (twin(coin.symbol, i) ? week(coin, i) : NaN) });
  show('HL prices, all its coins, by HL', hl, {});
}

/** Does it earn more when BTC rises, and from what? The proposed version since 2021, like the tables, by the phase known the day before. */
function phases(): void {
  const phase = btcPhases();
  for (const venue of ['binance', 'hyperliquid']) {
    const file = new URL(`../output/result-paper-${venue}.json`, import.meta.url);
    const { series, days } = JSON.parse(readFileSync(file, 'utf8')) as { series: Daily; days: DayLog[] };
    const rows = series.map(([t, net], k) => ({ which: phase.get(t)!, net, funding: -days[k]!.funding, costs: days[k]!.costs })).filter((_, k) => series[k]![0] >= day('2021-01-01'));
    for (const which of ['bull', 'range', 'bear', 'all']) {
      const part = rows.filter((r) => which === 'all' || r.which === which);
      const yearly = (pick: (r: (typeof rows)[number]) => number) => pct(mean(part.map(pick)) * 365);
      console.log(`${venue}, ${which}, ${part.length} days, a year: net ${yearly((r) => r.net)} = prices ${yearly((r) => r.net - r.funding + r.costs)}, funding ${yearly((r) => r.funding)}, costs ${yearly((r) => -r.costs)}`);
    }
    const [rise, rest] = [true, false].map((bull) => rows.filter((r) => (r.which === 'bull') === bull).map((r) => r.net)) as [number[], number[]];
    const error = Math.sqrt(std(rise) ** 2 / rise.length + std(rest) ** 2 / rest.length);
    console.log(`${venue}: rise against the rest, difference t ${((mean(rise) - mean(rest)) / error).toFixed(2)}`);
  }
}

({ ties, market, weights, ranking, venues, phases })[process.argv[2] as 'ties']();
