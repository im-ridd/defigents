import { readFileSync } from 'node:fs';
import { Book } from './book.ts';
import { fiveMinutes } from './candles.ts';
import { judgeIdea } from './idea.ts';
import { candles, costOf, fundingOf, HOUR, type Run } from './market.ts';
import { average } from './report.ts';
import { DAY, line, type Daily } from './stats.ts';

/**
 * Second round, two ways of being paid to wait: `node src/run-options.ts P|V`.
 * P buying again while the price falls (DCA), V selling options on BTC with their price movements covered every day.
 */
const LIMIT = 1.5;

// P: a first order at market, more and larger limit buys below, one limit sale above the average price.
interface Ladder {
  /** Distance of the first buy, how much wider and larger every following one is. */
  step: number;
  wider: number;
  larger: number;
  stop: boolean;
  k?: number;
}
const BUYS = 8;
const GAIN = 0.02;
export const MAIN: Ladder = { step: 0.02, wider: 1.3, larger: 1.3, stop: true };

interface Cycle {
  /** Prices of the buys still waiting and their units. */
  waiting: { price: number; units: number }[];
  units: number;
  spent: number;
  stop: number;
}

/** One coin: rows of instant, open, high, low, close, volume, its funding by hour and what an order at market costs. */
export interface Prices {
  coin: string;
  raw: Float64Array;
  funding: ReadonlyMap<number, number>;
  bps: number;
}
const major = (coin: string): Prices => ({ coin, raw: fiveMinutes(coin), funding: fundingOf(coin), bps: costOf(coin) });

export function ladder({ coin, raw, funding, bps }: Prices, o: Ladder): Run & { cycles: number; stops: number } {
  const [market, limit] = [bps * (o.k ?? 1), LIMIT * (o.k ?? 1)];
  const sizes = [1, ...Array.from({ length: BUYS }, (_, n) => o.larger ** n)];
  const whole = sizes.reduce((s, x) => s + x, 0);
  const book = new Book(1000);
  const series: Daily = [];
  let [before, cycles, stops] = [1000, 0, 0];
  let cycle: Cycle | undefined;
  const start = (price: number): Cycle => {
    const part = book.equity(() => price) / whole;
    const waiting: Cycle['waiting'] = [];
    let down = 0;
    for (let n = 1; n <= BUYS; n++) {
      down += o.step * o.wider ** (n - 1);
      const at = price * (1 - down);
      waiting.push({ price: at, units: (part * sizes[n]!) / at });
    }
    book.trade(coin, part / price, price, market);
    cycles += 1;
    return { waiting, units: part / price, spent: part, stop: o.stop ? waiting.at(-1)!.price * 0.9 : 0 };
  };
  for (let i = 0; i < raw.length; i += 6) {
    const [t, open, high, low, close] = [raw[i]!, raw[i + 1]!, raw[i + 2]!, raw[i + 3]!, raw[i + 4]!];
    if (!cycle) cycle = start(open);
    if (t % HOUR === 0) book.pay(coin, funding.get(t) ?? 0, open);
    let filled = false;
    // A buy is done only when the price goes below it; no sale in the candle of a buy, whose order is unknown.
    while (cycle.waiting.length > 0 && low < cycle.waiting[0]!.price) {
      const { price, units } = cycle.waiting.shift()!;
      const at = Math.min(open, price);
      book.trade(coin, units, at, limit);
      cycle.units += units;
      cycle.spent += units * at;
      filled = true;
    }
    const target = (cycle.spent / cycle.units) * (1 + GAIN);
    if (low <= cycle.stop) {
      book.trade(coin, -book.units.get(coin)!, Math.min(open, cycle.stop), market);
      stops += 1;
      cycle = undefined;
    } else if (!filled && high > target) {
      book.trade(coin, -book.units.get(coin)!, Math.max(open, target), limit);
      cycle = undefined;
    }
    const next = raw[i + 6];
    if (next === undefined || Math.floor(next / DAY) !== Math.floor(t / DAY)) {
      const equity = book.equity(() => close);
      const today = Math.floor(t / DAY) * DAY;
      series.push([today, equity / before - 1]);
      book.endDay(today, before);
      before = equity;
    }
  }
  return { series, days: book.days, cycles, stops };
}

// V: a thirtieth of a 30-day straddle sold every day, each option at the price given by the volatility index of the day.
const normal = (x: number) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - tail : tail;
};
/** Value and delta of a call plus a put with the same strike, no interest. */
export function straddle(spot: number, strike: number, years: number, vol: number): { value: number; delta: number } {
  if (years <= 0) return { value: Math.abs(spot - strike), delta: Math.sign(spot - strike) };
  const width = vol * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (width * width) / 2) / width;
  const [a, b] = [normal(d1), normal(d1 - width)];
  return { value: spot * (2 * a - 1) - strike * (2 * b - 1), delta: 2 * a - 1 };
}

interface Seller {
  size: number;
  k?: number;
  /** Not in the rules: points taken off the index, which also counts the dearer options far from the price. */
  less?: number;
  /** Not in the rules either: what options really sold for on a day, and how far below the index they are worth. */
  real?: (t: number, index: number) => { sold: number; worth: number };
  index?: ReadonlyMap<number, number>;
}
export const volatility = (file: 'dvol' | 'dvol-long') =>
  new Map<number, number>(JSON.parse(readFileSync(new URL(`../output/context/${file}.json`, import.meta.url), 'utf8')));
const TERM = 30;
export function sellVolatility({ size, k = 1, less = 0, real, index = volatility('dvol') }: Seller): Run & { premium: number; paid: number } {
  const bars = candles('BTC', DAY);
  const funding = fundingOf('BTC');
  const book = new Book(1000);
  const series: Daily = [];
  const sold: { units: number; strike: number; until: number }[] = [];
  let [before, premium, paid] = [1000, 0, 0];
  for (const bar of bars) {
    const today = index.get(bar.t);
    if (today === undefined) continue;
    const vol = (real ? real(bar.t, today).worth : today - less) / 100;
    const asked = real ? real(bar.t, today).sold / 100 : vol;
    for (let h = 0; h < 24; h++) book.pay('BTC', funding.get(bar.t + h * HOUR) ?? 0, bar.o);
    const now = bar.t + DAY;
    const price = bar.c;
    const worth = () => sold.reduce((s, x) => s + x.units * straddle(price, x.strike, (x.until - now) / (365 * DAY), vol).value, 0);
    while (sold.length > 0 && sold[0]!.until <= now) {
      const old = sold.shift()!;
      const value = old.units * straddle(price, old.strike, 0, vol).value;
      book.cash -= value;
      paid += value;
    }
    // Everything of the day is done at its close: the sale, then the cover for all the options still open.
    const equity = book.equity(() => price) - worth();
    const units = (equity * size) / TERM / price;
    const { value } = straddle(price, price, TERM / 365, asked);
    // Half of the spread is already in the price of the options really sold.
    const fee = units * (value * (real ? 0 : 0.01925) + 2 * price * 0.0003) * k;
    book.cash += units * value - fee;
    book.costs += fee;
    book.fills += 2;
    premium += units * value;
    sold.push({ units, strike: price, until: now + TERM * DAY });
    const wanted = sold.reduce((s, x) => s + x.units * straddle(price, x.strike, (x.until - now) / (365 * DAY), vol).delta, 0);
    book.trade('BTC', wanted - (book.units.get('BTC') ?? 0), price, 6.5 * k);
    const after = book.equity(() => price) - worth();
    series.push([bar.t, after / before - 1]);
    book.endDay(bar.t, before);
    before = after;
  }
  return { series, days: book.days, premium, paid };
}

const ideas: Record<string, () => void> = {
  P: () => {
    const three = (o: Ladder) => average(['BTC', 'ETH', 'SOL'].map((c) => ladder(major(c), o)));
    judgeIdea({
      letter: 'P', name: 'buying again while it falls (DCA)', from: '2024-01-01', main: three(MAIN), twice: three({ ...MAIN, k: 2 }),
      neighbours: [
        ['no stop', three({ ...MAIN, stop: false })], ['equal steps of 1%', three({ ...MAIN, step: 0.01, wider: 1 })],
        ['equal steps of 2%', three({ ...MAIN, step: 0.02, wider: 1 })], ['BTC alone', ladder(major('BTC'), MAIN)],
      ],
    });
    for (const coin of ['BTC', 'ETH', 'SOL']) {
      const { cycles, stops } = ladder(major(coin), MAIN);
      console.log(`${coin}: ${cycles} cycles, ${stops} stops`);
    }
  },
  V: () => {
    const main = sellVolatility({ size: 1 });
    judgeIdea({
      letter: 'V', name: 'selling volatility', from: '2024-02-03', main, twice: sellVolatility({ size: 1, k: 2 }),
      neighbours: [['half the size', sellVolatility({ size: 0.5 })], ['no costs', sellVolatility({ size: 1, k: 0 })]],
    });
    console.log(`premium collected ${main.premium.toFixed(0)}, paid at expiry ${main.paid.toFixed(0)} on 1,000 of capital`);
    for (const less of [1, 2, 3]) console.log(line(`options ${less} points cheaper than the index (a check)`, sellVolatility({ size: 1, less }).series));
  },
};
if (import.meta.main) ideas[process.argv[2] ?? '']!();
