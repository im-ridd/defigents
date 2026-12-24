import { carry, MAIN, type CarryOptions } from './carry.ts';
import { judge } from './judge.ts';
import { loadPanel } from './panel.ts';
import { average } from './report.ts';
import { between, day, figures, line, mean, pct, std, type Daily } from './stats.ts';

/**
 * Candidate A after the verdict, not part of the rules fixed before: how much depends on the weekday, what a stop on each
 * coin does (the app always asks for one), who earns (long, short, funding), and what a random ranking gives.
 * `node src/run-carry-risk.ts stops|small|placebo`
 */
const PUBLISHED = day('2024-01-01');
const coins = loadPanel();
const seven = (o: CarryOptions) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => carry(coins, { ...o, weekday }));

if (process.argv[2] === 'stops') {
  for (const [name, stop] of [['no stop', undefined], ['stop 50%', 0.5], ['stop 30%', 0.3]] as const) {
    const runs = seven({ ...MAIN, ...(stop === undefined ? {} : { stop }) });
    const show = (r: Daily) => `${pct(figures(r).annual, 0).padStart(5)} (${pct(-figures(r).drawdown, 0)})`;
    console.log(`${name}: a year (deepest fall) by weekday, all      ${runs.map((r) => show(r.series)).join('  ')}`);
    console.log(`${name}: a year (deepest fall) by weekday, after    ${runs.map((r) => show(between(r.series, PUBLISHED))).join('  ')}`);
    const mixed = average(runs.map((r) => ({ series: r.series, days: r.book.days }))).series;
    console.log(line('   seven weekdays together, all', mixed));
    console.log(line('   seven weekdays together, after', between(mixed, PUBLISHED)));
    console.log(line('   Monday, all', runs[0]!.series));
    console.log(line('   Monday, after', between(runs[0]!.series, PUBLISHED)));
    console.log(`   Monday: stops ${runs[0]!.stops}; long side ${pct(runs[0]!.sides.long)}, short side ${pct(runs[0]!.sides.short)}; price ${pct(runs[0]!.price)}, funding ${pct(runs[0]!.funding)}`);
  }
} else if (process.argv[2] === 'small') {
  const show = (name: string, o: CarryOptions) => {
    const r = carry(coins, o);
    console.log(line(`${name}, all`, r.series));
    console.log(line(`${name}, after`, between(r.series, PUBLISHED)), `orders each ${mean(r.orders).toFixed(1)}`);
    return r.series;
  };
  const stop = { ...MAIN, stop: 0.5 };
  show('fifths, stop 50%', { ...stop, share: 1 / 5 });
  show('equal weights, stop 50%', { ...stop, equalWeights: true });
  for (const capital of [5000, 1000, 500, 250]) show(`stop 50%, ${capital} USDC, orders ≥ 10`, { ...stop, minOrder: 10 / capital });
  const main = show('stop 50%', stop);
  console.log(line('since the source, 2026-10-26', between(main, day('2026-10-26'))), pct(figures(between(main, day('2026-10-26'))).total));
  const paper = carry(coins, { ...stop, minOrder: 0.01 });
  judge('since 2020', paper.series, paper.book.days);
} else {
  // A random score instead of the funding: same coins, weights and costs.
  const real = figures(carry(coins, MAIN).series).sharpe;
  const realAfter = figures(between(carry(coins, MAIN).series, PUBLISHED)).sharpe;
  const draws = Array.from({ length: 150 }, () => {
    const series = carry(coins, { ...MAIN, score: () => Math.random() }).series;
    return [figures(series).sharpe, figures(between(series, PUBLISHED)).sharpe] as const;
  });
  for (const [name, k, value] of [['all', 0, real], ['after', 1, realAfter]] as const) {
    const v = draws.map((d) => d[k]);
    console.log(`${name}: funding ranking Sharpe ${value.toFixed(2)}; 150 random rankings: mean ${mean(v).toFixed(2)}, spread ${std(v).toFixed(2)}, best ${Math.max(...v).toFixed(2)}, better than the funding ${v.filter((x) => x >= value).length}`);
  }
}
