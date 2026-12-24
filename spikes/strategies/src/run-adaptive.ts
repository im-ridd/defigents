import { Book } from './book.ts';
import { HOUR, hourColumn, hasHours, loadHours } from './hourly.ts';
import { judgeIdea } from './idea.ts';
import type { Run } from './market.ts';
import { dateOf, DAYS, indexOf, loadPanel, median, sideCost, trades, window, type Coin } from './panel.ts';
import { between, DAY, line, mean, pct, std, type Daily } from './stats.ts';

/**
 * Second round, F: trend on 6-hour candles with the parameters chosen again every month for each coin.
 * `node src/run-adaptive.ts`
 */
const BARS = 4;
const LOOKBACKS = [4, 12, 28];
const JUMPS = [0.02, 0.05, 0.1];
const TRAILS = [2, 2.5, 3, 3.5];

interface Bars {
  /** One value for every six hours since the first day of the panel; NaN when the coin does not trade. */
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  range: Float64Array;
}

function sixHours(symbol: string): Bars {
  const hours = loadHours(symbol);
  const at = (field: 'open' | 'high' | 'low' | 'close') => hourColumn(hours, field, dateOf(0), DAYS * 24);
  const [o, h, l, c] = [at('open'), at('high'), at('low'), at('close')];
  const make = () => new Float64Array(DAYS * BARS).fill(NaN);
  const bars: Bars = { open: make(), high: make(), low: make(), close: make(), range: make() };
  for (let i = 0; i < DAYS * BARS; i++) {
    for (let k = i * 6; k < i * 6 + 6; k++) {
      if (Number.isNaN(c[k]!)) continue;
      if (Number.isNaN(bars.open[i]!)) [bars.open[i], bars.high[i], bars.low[i]] = [o[k]!, h[k]!, l[k]!];
      bars.high[i] = Math.max(bars.high[i]!, h[k]!);
      bars.low[i] = Math.min(bars.low[i]!, l[k]!);
      bars.close[i] = c[k]!;
    }
  }
  // Average true range of 14 candles, smoothed as Wilder does.
  let known = 0;
  for (let i = 1; i < bars.close.length; i++) {
    const last = bars.close[i - 1]!;
    const move = Math.max(bars.high[i]!, last) - Math.min(bars.low[i]!, last);
    if (Number.isNaN(move)) known = 0;
    else bars.range[i] = known++ === 0 ? move : bars.range[i - 1]! + (move - bars.range[i - 1]!) / Math.min(known, 14);
  }
  return bars;
}

interface Choice {
  lookback: number;
  jump: number;
  trail: number;
}
const GRID: Choice[] = LOOKBACKS.flatMap((lookback) => JUMPS.flatMap((jump) => TRAILS.map((trail) => ({ lookback, jump, trail }))));

interface State {
  side: number;
  stop: number;
}
/** The side to hold from the open of candle `i`, decided at the close before; the stop only moves towards the price. */
function decide(b: Bars, i: number, side: 1 | -1, c: Choice, s: State): void {
  const [close, back, range] = [b.close[i - 1]!, b.close[i - 1 - c.lookback]!, b.range[i - 1]!];
  if (s.side !== 0 && (close - s.stop) * side < 0) s.side = 0;
  else if (s.side === 0 && (close / back - 1) * side > c.jump) [s.side, s.stop] = [side, -side * Infinity];
  if (s.side !== 0) s.stop = side > 0 ? Math.max(s.stop, close - c.trail * range) : Math.min(s.stop, close + c.trail * range);
}

/** Sharpe of a year of one choice over the candles from `from` to `to`, costs included. */
function past(b: Bars, from: number, to: number, side: 1 | -1, c: Choice, cost: number): number {
  const s: State = { side: 0, stop: 0 };
  const out: number[] = [];
  for (let i = from; i < to; i++) {
    const before = s.side;
    decide(b, i, side, c, s);
    const r = s.side * (b.close[i]! / b.open[i]! - 1) - Math.abs(s.side - before) * cost;
    if (Number.isNaN(r)) return -Infinity;
    out.push(r);
  }
  return (mean(out) / (std(out) || Infinity)) * Math.sqrt(BARS * 365);
}

interface Options {
  long: number;
  /** Months of the choice. */
  months: number;
  fixed?: Choice;
  k?: number;
  skip?: ReadonlySet<string>;
  /** Not a strategy: chooses the parameters on the very month they trade, to see what looking ahead is worth. */
  peek?: boolean;
}
const MAIN: Options = { long: 0.7, months: 1 };

const coins = loadPanel();
const cache = new Map<string, Bars>();
function barsOf(coin: Coin): Bars | undefined {
  const symbol = coin.symbol.replace('#2', '');
  if (!cache.has(symbol)) {
    if (!hasHours(symbol)) return undefined;
    cache.set(symbol, sixHours(symbol));
  }
  return cache.get(symbol)!;
}

interface Held {
  coin: Coin;
  bars: Bars;
  side: 1 | -1;
  choice: Choice;
  state: State;
  share: number;
}

function adaptive(o: Options): Run & { byCoin: Map<string, number>; active: number[] } {
  const book = new Book(1000);
  const series: Daily = [];
  const byCoin = new Map<string, number>();
  const active: number[] = [];
  let held = new Map<string, Held>();
  let before = 1000;
  const k = o.k ?? 1;
  const choose = (i: number): Map<string, Held> => {
    const ranked = [...coins.values()]
      .filter((c) => i - c.first >= 60 && trades(c, i) && trades(c, i - 1) && !o.skip?.has(c.symbol))
      .map((c) => ({ c, volume: median(window(c.volume, i, 30)) }))
      .sort((a, b) => b.volume - a.volume)
      .map(({ c }) => c);
    const start = new Date(dateOf(i));
    const month = (n: number) => Math.min(DAYS, (Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + n, 1) - dateOf(0)) / DAY);
    const [first, last] = o.peek ? [i, month(1)] : [month(-o.months), i];
    const out = new Map<string, Held>();
    for (const [side, group, least] of [[1, ranked.slice(0, 15), 1.3], [-1, ranked.slice(25, 40), 1.7]] as const) {
      const good: Held[] = [];
      for (const coin of group) {
        const bars = barsOf(coin);
        if (!bars) continue;
        const best = (o.fixed ? [o.fixed] : GRID)
          .map((choice) => ({ choice, sharpe: past(bars, first * BARS, last * BARS, side, choice, (sideCost(coin.symbol) * k) / 10_000) }))
          .sort((a, b) => b.sharpe - a.sharpe)[0]!;
        const old = held.get(coin.symbol);
        const state = old && old.side === side ? old.state : { side: 0, stop: 0 };
        if (best.sharpe >= least) good.push({ coin, bars, side, choice: best.choice, state, share: 0 });
      }
      for (const h of good) out.set(h.coin.symbol, { ...h, share: (side * (side > 0 ? o.long : 1 - o.long)) / good.length });
    }
    return out;
  };
  for (let i = indexOf('2021-01-01'); i < DAYS; i++) {
    const first = new Date(dateOf(i)).getUTCDate() === 1;
    if (first) {
      held = choose(i);
      active.push(held.size);
    }
    for (let b = i * BARS; b < (i + 1) * BARS; b++) {
      const price = (at: 'open' | 'close') => (symbol: string) => {
        const bars = barsOf(coins.get(symbol)!)!;
        for (let j = b; j > b - 200; j--) if (!Number.isNaN(bars[j === b ? at : 'close'][j]!)) return bars[j === b ? at : 'close'][j]!;
        throw new Error(`no price for ${symbol}`);
      };
      const equity = book.equity(price('open'));
      for (const symbol of [...book.units.keys()]) if (!held.has(symbol)) book.trade(symbol, -book.units.get(symbol)!, price('open')(symbol), sideCost(symbol) * k);
      for (const [symbol, h] of held) {
        const was = h.state.side;
        if (Number.isNaN(h.bars.open[b]!)) continue;
        decide(h.bars, b, h.side, h.choice, h.state);
        if (h.state.side === was && !(first && b === i * BARS)) continue;
        const wanted = h.state.side === 0 ? 0 : (h.share * equity) / h.bars.open[b]!;
        book.trade(symbol, wanted - (book.units.get(symbol) ?? 0), h.bars.open[b]!, sideCost(symbol) * k);
      }
      for (const [symbol, units] of book.units) {
        const rate = (coins.get(symbol)!.funding[i] || 0) / BARS;
        const [open, close] = [price('open')(symbol), price('close')(symbol)];
        book.pay(symbol, rate, open);
        if (dateOf(i) >= Date.UTC(2025, 0, 1)) byCoin.set(symbol, (byCoin.get(symbol) ?? 0) + (units * (close - open * (1 + rate))) / before);
      }
      if (b === (i + 1) * BARS - 1) {
        const end = book.equity(price('close'));
        series.push([dateOf(i), end / before - 1]);
        book.endDay(dateOf(i), before);
        before = end;
      }
    }
  }
  return { series, days: book.days, byCoin, active };
}

const main = adaptive(MAIN);
const best = [...main.byCoin].sort((a, b) => b[1] - a[1]).slice(0, 3);
console.log('coins held in an average month', mean(main.active).toFixed(1), '- best after the source', best.map(([s, r]) => `${s} ${pct(r)}`).join(', '));
judgeIdea({
  letter: 'F', name: 'trend with parameters chosen every month', from: '2025-01-01', main, twice: adaptive({ ...MAIN, k: 2 }),
  neighbours: [
    ['half and half', adaptive({ ...MAIN, long: 0.5 })], ['chosen on three months', adaptive({ ...MAIN, months: 3 })],
    ['fixed parameters', adaptive({ ...MAIN, fixed: { lookback: 12, jump: 0.05, trail: 2.5 } })],
  ],
  without: adaptive({ ...MAIN, skip: new Set(best.map(([s]) => s)) }).series,
});
const peek = adaptive({ ...MAIN, peek: true }).series;
console.log(line('choosing on the same month: cheating', peek));
console.log(line('   2022–2024, the years of the source', between(peek, Date.UTC(2022, 0, 1), Date.UTC(2025, 0, 1))));
console.log(line('   the honest choice, same years', between(main.series, Date.UTC(2022, 0, 1), Date.UTC(2025, 0, 1))));
