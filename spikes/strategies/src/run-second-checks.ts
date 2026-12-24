import { atTen, averageOf, besideTheBots, eightBots, group, read } from './bench.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { candles, follow, sma, type Run } from './market.ts';
import { between, correlation, DAY, day, figures, line, pct, type Daily } from './stats.ts';

/**
 * Second round, checks decided after the results on the ideas that came closest: `node src/run-second-checks.ts`.
 * W against the plain average of the price, P against the same mean exposure held still, everything next to the bots.
 */
const cut = (s: Daily, from = '2021-01-01') => between(s, day(from));
const show = (name: string, s: Daily, from = '2024-01-01') => {
  console.log(line(name, between(s, day(from))), `whole fall ${pct(-figures(s).drawdown)}`);
};
const closes = dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY));

// W: is the MVRV more than the trend of the price?
const spot = closes.map(([t, c], i, all) => ({ t, o: all[i - 1]?.[1] ?? c, h: c, l: c, c, v: 1 }));
const mean200 = sma(spot.map((b) => b.c), 200);
const above = (lag: number): Run => follow(spot, { want: (i) => (i <= 200 + lag ? undefined : spot[i - lag]!.c > mean200[i - lag]! ? 1 : 0) }, { from: day('2018-01-01'), bps: 8.5 });
const w = read('result-second-W');
show('W, MVRV above its average', w);
show('   price above its 200-day average', above(1).series);
show('   the same, a day later', above(2).series);
console.log('   weekly correlation of the two', correlation(w, above(2).series).toFixed(2), '- W with trend following', correlation(cut(w), cut(group('trend-following', ['BTC', 'ETH']))).toFixed(2));
const days = [...new Map(w).keys()].filter((t) => t >= day('2018-01-01'));
const held = (s: Daily) => new Map(s.map(([t, r]) => [t, r !== 0]));
const [a, b] = [held(w), held(above(2).series)];
console.log('   same position on', pct(days.filter((t) => a.get(t) === b.get(t)).length / days.length, 0), 'of the days');

// P: how much of it is only being long?
const three = ['BTC', 'ETH', 'SOL'];
const asset = averageOf(three.map((c) => candles(c, DAY).slice(1).map((x, i): [number, number] => [x.t, x.c / candles(c, DAY)[i]!.c - 1])));
const p = read('result-second-P');
const slope = (s: Daily, market: Daily) => {
  const m = new Map(market);
  const rows = s.filter(([t]) => m.has(t)).map(([t, r]) => [r, m.get(t)!] as const);
  const [x, y] = [rows.reduce((v, [, q]) => v + q, 0) / rows.length, rows.reduce((v, [q]) => v + q, 0) / rows.length];
  return rows.reduce((v, [r, q]) => v + (q - x) * (r - y), 0) / rows.reduce((v, [, q]) => v + (q - x) ** 2, 0);
};
for (const from of ['2020-10-01', '2024-01-01']) {
  const beta = slope(cut(p, from), cut(asset, from));
  show(`P since ${from.slice(0, 4)}`, p, from);
  show(`   ${pct(beta, 0)} of the three coins held still`, asset.map(([t, r]) => [t, beta * r]), from);
}

// Everything next to the eight bots: a quarter of the risk, both at 10% of volatility a year.
const base = figures(atTen(cut(eightBots())));
console.log(`\nthe eight bots at 10% volatility: Sharpe ${base.sharpe.toFixed(2)}, fall ${pct(-base.drawdown)}`);
for (const [name, file] of [['A as in the card', 'paper-binance'], ...'F G H I J K L M N O P Q R S T U V W X Y Z'.split(' ').map((l) => [l, `second-${l}`])] as const) {
  console.log(`${name.padEnd(18)} ${besideTheBots(read(`result-${file}`))}`);
}
