import { dailyCloses } from './candles.ts';
import { dateOf, indexOf, loadPanel } from './panel.ts';
import { btcPhases, report, save } from './report.ts';
import { between, day, line, pct } from './stats.ts';
import { MAIN, trend, WINDOWS, type TrendOptions } from './trend.ts';

/** Candidate B: `node src/run-trend.ts main`, `neighbours` or `single` (BTC, ETH, SOL alone). */
const PUBLISHED = day('2025-04-04');
const coins = loadPanel();
const show = (name: string, o: TrendOptions) => {
  const r = trend(coins, o);
  console.log(line(`${name}, all`, r.series));
  console.log(line(`${name}, after`, between(r.series, PUBLISHED)));
  return r;
};
const best = (byCoin: ReadonlyMap<string, number>, n: number) => [...byCoin].sort((a, b) => b[1] - a[1]).slice(0, n);

if (process.argv[2] === 'neighbours') {
  show('long and short', { ...MAIN, short: true });
  show('10 coins', { ...MAIN, universe: 10 });
  show('30 coins', { ...MAIN, universe: 30 });
  show('n up to 60', { ...MAIN, windows: WINDOWS.filter((n) => n <= 60) });
  show('n from 60', { ...MAIN, windows: WINDOWS.filter((n) => n >= 60) });
  show('volatility of 30 days', { ...MAIN, volatilityDays: 30 });
} else if (process.argv[2] === 'single') {
  for (const coin of ['BTC', 'ETH', 'SOL']) {
    const symbol = `${coin}USDT`;
    const first = dateOf(coins.get(symbol)!.first);
    const before = dailyCloses(coin, [{ t: first, o: 0, h: 0, l: 0, c: 0, v: 0 }]).filter(([t]) => t < first).map(([, c]) => c);
    const r = trend(coins, { ...MAIN, only: symbol }, before);
    console.log(`\n${coin}: average exposure ${pct(r.exposure)}, changes ${r.changes}, orders ${r.book.fills}`);
    report(r.series, r.book.days, btcPhases(), PUBLISHED);
    save(`trend-${coin}`, { series: r.series, days: r.book.days });
  }
} else {
  const r = trend(coins, MAIN);
  report(r.series, r.book.days, btcPhases(), PUBLISHED);
  save('trend', { series: r.series, days: r.book.days });
  console.log(`average exposure ${pct(r.exposure)}, signal changes ${r.changes}, orders ${r.book.fills}, coins a month ${Math.min(...r.months)}-${Math.max(...r.months)}`);
  const hard = show('costs x2', { ...MAIN, costs: 2 });
  save('trend-twice', { series: hard.series, days: hard.book.days });
  show('no costs', { ...MAIN, costs: 0 });
  const recent = trend(coins, { ...MAIN, countFrom: indexOf('2025-04-04') }).byCoin;
  console.log('best coins, all', best(r.byCoin, 6).map(([s, v]) => `${s} ${pct(v)}`).join(', '), '| after', best(recent, 6).map(([s, v]) => `${s} ${pct(v)}`).join(', '));
  show('without the best 3 (all)', { ...MAIN, skip: new Set(best(r.byCoin, 3).map(([s]) => s)) });
  show('without the best 3 (after)', { ...MAIN, skip: new Set(best(recent, 3).map(([s]) => s)) });
}
