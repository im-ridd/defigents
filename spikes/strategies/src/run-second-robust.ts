import { atTen, eightBots, read } from './bench.ts';
import { carry, MAIN, type CarryOptions } from './carry.ts';
import { DAYS, indexOf, loadPanel, trades, type Coin } from './panel.ts';
import { hyperliquidPanel, twins } from './run-hyperliquid.ts';
import { between, byYear, correlation, day, figures, line, pct, type Daily } from './stats.ts';

/**
 * Second round, two more checks decided after the results: `node src/run-second-robust.ts momentum|together`.
 * `momentum`: idea G at the prices, volumes and funding of Hyperliquid. `together`: all the ideas with the same risk,
 * so that nothing is chosen after seeing the results.
 */
const change = (days: number) => (coin: Coin, i: number) => coin.close[i - 1]! / (coin.close[i - 1 - days] ?? NaN) - 1;
const years = (s: Daily) => [...byYear(s)].map(([y, f]) => `${y} ${pct(f.total)} (${pct(-f.drawdown)})`).join('  ');

function momentum(): void {
  const coins = hyperliquidPanel();
  const start = indexOf('2024-01-01');
  const opposite = (n: number) => (coin: Coin, i: number) => -change(n)(coin, i);
  const run = (o: Partial<CarryOptions> = {}) => carry(coins, { ...MAIN, score: opposite(21), start, ...o });
  const main = run();
  console.log(line('G on Hyperliquid', main.series));
  console.log('   years', years(main.series), '| correlation with the eight bots', correlation(main.series, eightBots()).toFixed(2));
  console.log(line('   double costs', run({ costs: 2 }).series));
  for (const n of [14, 28]) console.log(line(`   ${n} days`, run({ score: opposite(n) }).series));
  console.log(line('   equal weights', run({ equalWeights: true }).series));
  console.log(line('   fifths', run({ share: 1 / 5 }).series));
  for (const weekday of [2, 3, 4, 5, 6, 7]) console.log(line(`   weekday ${weekday}`, run({ weekday }).series));
  const twin = twins(loadPanel());
  const there = (coin: Coin, i: number) => (i < DAYS && trades(coin, i) && twin(coin.symbol, i) ? -change(21)(coin, i) : NaN);
  console.log(line('   only coins that Binance has too', run({ score: there }).series));
}

function together(): void {
  const names = [...'BCDE'].map((l) => ({ B: 'trend', C: 'ibs', D: 'listings', E: 'grid' })[l]!);
  const letters = [...'FGHIJKLMNOPQRSTUVWXYZ'].map((l) => `second-${l}`);
  const mix = (files: string[]): Daily => {
    const parts = files.map((f) => new Map(atTen(between(read(`result-${f}`), day('2021-01-01')))));
    const days = [...new Set(parts.flatMap((p) => [...p.keys()]))].sort((a, b) => a - b);
    return days.map((t) => {
      const there = parts.flatMap((p) => (p.has(t) ? [p.get(t)!] : []));
      return [t, there.reduce((s, r) => s + r, 0) / there.length];
    });
  };
  const show = (name: string, files: string[]) => {
    const s = atTen(mix(files));
    console.log(line(`${name} at 10%`, s), '| since 2024', pct(figures(between(s, day('2024-01-01'))).annual), '|', years(s));
  };
  show('all 26', ['carry', ...names, ...letters]);
  show('the 25 without A', [...names, ...letters]);
  show('chosen now: A P G W', ['paper-binance', 'second-P', 'second-G', 'second-W']);
  show('chosen now: P G W', ['second-P', 'second-G', 'second-W']);
}
({ momentum, together })[process.argv[2] as 'momentum' | 'together']();
