import { decimalFromNumber, type DecimalString, type MarketCandle, type PerpBook, type PerpQuote } from '../../../packages/core/src/index.ts';
import type * as Rules from '../../../packages/strategies/src/index.ts';
import { carry, eligible, MAIN, PAPER, targets, type CarryOptions } from './carry.ts';
import { candlesOf } from './fetch-hyperliquid.ts';
import { DAYS, dateOf, indexOf, loadPanel, trades, window, type Coin } from './panel.ts';
import { hyperliquidPanel, twins } from './run-hyperliquid.ts';
import { byYear, day, DAY, figures, pct, type Daily } from './stats.ts';

/**
 * The rules of the Lab's trial (packages/strategies/src/basket) on the data of this research, against the simulator that
 * produced its numbers: the coins and the weights of every Monday, then the money day by day. Both see one candle a day
 * and pay 8.5 basis points an order. `node src/check-lab.ts`
 */
const rules: typeof Rules = await import(process.env.LAB_RULES ?? '../../../packages/strategies/src/index.ts');
const { CoinBasket, isBasketCoin, newCoinBasket, parseCoinBasketConfig, profileOf, byVolume, rankCoins, BASKET_RULES } = rules;

const HOUR = 3_600_000;
const coins = hyperliquidPanel();
const twin = twins(loadPanel());
const start = indexOf('2024-01-01');
const score = (coin: Coin, i: number): number => {
  const other = twin(coin.symbol, i);
  return other ? window(other.funding, i, MAIN.signal).reduce((s, x) => s + x, 0) : NaN;
};
const options: CarryOptions = { ...PAPER, score, start };

const text = (x: number): DecimalString => decimalFromNumber(x);
const candles = new Map(
  [...coins.keys()].map((coin): [string, MarketCandle[]] => [
    coin,
    candlesOf(coin).map(([t, o, h, l, c, usd]) => ({
      start: new Date(t), open: text(o), high: text(h), low: text(l), close: text(c), volume: text((usd * 4) / (o + h + l + c)),
    })),
  ]),
);

/** The coins that qualify on a day, as the worker finds them. */
function reading(i: number): Rules.BasketReading {
  const monday = dateOf(i);
  const profiles = [...coins.values()]
    .filter((c) => isBasketCoin(c.symbol) && trades(c, i))
    .flatMap((c) => profileOf(c.symbol, candles.get(c.symbol)!.filter((d) => d.start.getTime() < monday && d.start.getTime() >= monday - 90 * DAY), monday) ?? [])
    .sort(byVolume);
  const scored = profiles.flatMap((p) => {
    const funding = score(coins.get(p.coin)!, i);
    return Number.isNaN(funding) ? [] : [{ ...p, funding: text(funding) }];
  });
  return { monday, coins: scored.slice(0, BASKET_RULES.universe), unread: [] };
}

const quotes = (i: number, column: 'open' | 'close'): Map<string, PerpQuote> =>
  new Map(
    [...coins.values()].filter((c) => trades(c, i)).map((c) => [
      c.symbol,
      { venue: 'hyperliquid', coin: c.symbol, mark: text(c[column][i]!), funding: text(0), volume24h: text(0) },
    ]),
  );
/** Four basis points from the price: with the fee, the 8.5 of the simulator. */
const book = (price: number): PerpBook => ({
  bids: [{ price: text(price * 0.9996), size: text(1e12) }],
  asks: [{ price: text(price * 1.0004), size: text(1e12) }],
});

let [same, mondays, worst] = [0, 0, 0];
const config = parseCoinBasketConfig({ kind: 'coin-basket', capital: '1000' });
const state = newCoinBasket(config, dateOf(start - 1));
const series: Daily = [];
let before = 1000;

/** The coins and the weights of a Monday against the simulator's own. */
function compare(i: number, read: Rules.BasketReading): void {
  const theirs = targets(eligible(coins, i, options), i, options);
  const ours = new Map(rankCoins(read.coins).filter((c) => c.side).map((c) => [c.coin, c.side === 'long' ? c.weight : -c.weight]));
  const gap = Math.max(...[...new Set([...theirs.keys(), ...ours.keys()])].map((c) => Math.abs((theirs.get(c) ?? 0) - (ours.get(c) ?? 0))), 0);
  mondays += 1;
  worst = Math.max(worst, gap);
  if (gap < 1e-9) same += 1;
  else console.log(new Date(dateOf(i)).toISOString().slice(0, 10), 'differs by', pct(gap, 3), [...theirs.keys()].filter((c) => !ours.has(c)), [...ours.keys()].filter((c) => !theirs.has(c)));
}

for (let i = start; i < DAYS; i++) {
  const at = dateOf(i);
  const basket = new CoinBasket(state, config);
  const open = quotes(i, 'open');
  // Three steps without a price: a coin that left the list is settled.
  for (const hour of [0, 3]) basket.follow(open, at + hour * HOUR);
  for (const position of [...basket.leaving()]) basket.leave(position, undefined);
  const monday = basket.due(at + 60_000);
  if (monday !== undefined) {
    const read = reading(i);
    compare(i, read);
    if (read.coins.length < BASKET_RULES.least) basket.pass(read);
    else {
      const wanted = basket.review(read, open, at + 60_000);
      for (const position of [...basket.leaving()]) basket.leave(position, book(coins.get(position.coin)!.open[i]!));
      for (const target of wanted) basket.trade(target, book(coins.get(target.coin)!.open[i]!), at + 60_000);
      for (const p of basket.account.positions) p.base = text(coins.get(p.coin)!.open[i]!);
    }
  }
  if (state.tradingSince === null) continue;
  // The funding of the day in its first hour, then the prices it touched.
  basket.payFunding((coin, hour) => text(hour === at ? coins.get(coin)!.funding[i]! || 0 : 0), open, at + 24 * HOUR);
  const tapes = new Map(basket.account.positions.map((p) => {
    const c = coins.get(p.coin)!;
    const close = text(p.side === 'long' ? c.high[i]! : c.low[i]!);
    return [p.coin, { from: at, minutes: [{ start: at, low: text(c.low[i]!), high: text(c.high[i]!), close }] }];
  }));
  basket.stopOut(tapes, at + 24 * HOUR);
  basket.follow(quotes(i, 'close'), at + 24 * HOUR - 1);
  basket.measure();
  const equity = Number(basket.account.equity());
  series.push([at, equity / before - 1]);
  before = equity;
}

const theirs = carry(coins, options);
console.log(`Mondays with the same coins and weights: ${same} of ${mondays} (largest difference ${pct(worst, 4)})`);
const show = (name: string, s: Daily): void => {
  const f = figures(s);
  console.log(`${name.padEnd(10)} ${pct(f.total)} in all, ${pct(f.annual)} a year, deepest fall ${pct(-f.drawdown)}; ${[...byYear(s)].map(([y, x]) => `${y} ${pct(x.total)}`).join(', ')}`);
};
show('simulator', theirs.series);
show('the Lab', series);
const lab = new Map(series);
const gaps = theirs.series.map(([t, r]) => Math.abs(r - (lab.get(t) ?? 0)));
console.log(`largest difference in a day ${pct(Math.max(...gaps), 3)}; orders ${theirs.book.fills} and ${state.account.orders}; stops ${theirs.stops} and ${state.stops}; Mondays passed over ${state.passed}`);
const { traded, fees, crossing, funding } = state.account;
console.log(`the Lab: traded ${Number(traded).toFixed(0)} USD, fees ${fees}, books ${crossing}, funding ${funding}, deepest fall ${pct(state.deepest)}`);
console.log(`steadiest coin ever ranked: ${pct(Math.min(...Array.from({ length: DAYS - start }, (_, k) => start + k).filter((i) => new Date(dateOf(i)).getUTCDay() === 1).flatMap((i) => reading(i).coins.map((c) => c.volatility))), 2)} a day; since ${new Date(day('2024-01-01')).toISOString().slice(0, 10)}`);
