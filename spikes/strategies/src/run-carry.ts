import { carry, MAIN, type CarryOptions } from './carry.ts';
import { indexOf, loadPanel } from './panel.ts';
import { average, btcPhases, report, save } from './report.ts';
import { between, day, line, pct } from './stats.ts';

/** Candidate A: `node src/run-carry.ts main` or `node src/run-carry.ts neighbours`. */
const PUBLISHED = day('2024-01-01');
const coins = loadPanel();
const show = (name: string, o: CarryOptions) => {
  const r = carry(coins, o);
  console.log(line(`${name}, all`, r.series));
  console.log(line(`${name}, after`, between(r.series, PUBLISHED)));
  return r;
};
const best = (byCoin: ReadonlyMap<string, number>, n: number) => [...byCoin].sort((a, b) => b[1] - a[1]).slice(0, n);

if (process.argv[2] === 'neighbours') {
  show('funding of 3 days', { ...MAIN, signal: 3 });
  show('funding of 14 days', { ...MAIN, signal: 14 });
  show('every day', { ...MAIN, every: 1 });
  show('fifths', { ...MAIN, share: 1 / 5 });
  show('20 coins', { ...MAIN, universe: 20 });
  show('50 coins', { ...MAIN, universe: 50 });
  show('equal weights', { ...MAIN, equalWeights: true });
  const others = [2, 3, 4, 5, 6, 7].map((weekday) => carry(coins, { ...MAIN, weekday }));
  const mixed = average(others.map((r) => ({ series: r.series, days: r.book.days }))).series;
  console.log(line('other six weekdays, all', mixed));
  console.log(line('other six weekdays, after', between(mixed, PUBLISHED)));
  others.forEach((r, i) => console.log(line(`  weekday ${i + 2}, after`, between(r.series, PUBLISHED))));
} else {
  const r = carry(coins, MAIN);
  report(r.series, r.book.days, btcPhases(), PUBLISHED);
  save('carry', { series: r.series, days: r.book.days });
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  console.log(`rebalances ${r.rebalances}, orders each ${mean(r.orders).toFixed(1)}, positions ${mean(r.size).toFixed(1)}; price ${pct(r.price)} funding ${pct(r.funding)} (sums of daily shares)`);
  // Not part of the rules fixed before: the version with a stop on each coin, for `combine.ts carry-stop`.
  const stopped = show('stop 50%', { ...MAIN, stop: 0.5 });
  save('carry-stop', { series: stopped.series, days: stopped.book.days });
  show('stop 50%, costs x2', { ...MAIN, stop: 0.5, costs: 2 });
  const hard = show('costs x2', { ...MAIN, costs: 2 });
  save('carry-twice', { series: hard.series, days: hard.book.days });
  show('no costs', { ...MAIN, costs: 0 });
  const recent = carry(coins, { ...MAIN, countFrom: indexOf('2024-01-01') }).byCoin;
  console.log('best coins, all', best(r.byCoin, 6).map(([s, v]) => `${s} ${pct(v)}`).join(', '), '| after', best(recent, 6).map(([s, v]) => `${s} ${pct(v)}`).join(', '));
  show('without the best 3 (all)', { ...MAIN, skip: new Set(best(r.byCoin, 3).map(([s]) => s)) });
  show('without the best 3 (after)', { ...MAIN, skip: new Set(best(recent, 3).map(([s]) => s)) });
}
