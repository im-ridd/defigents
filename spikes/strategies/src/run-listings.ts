import { indexOf, dateOf, loadPanel } from './panel.ts';
import { listings, MAIN, type ListingOptions, type Short } from './listings.ts';
import { btcPhases, report, save } from './report.ts';
import { between, day, line, mean, pct, std, yearOf } from './stats.ts';

/** Candidate D on every perp listed by Binance since 2021. `node src/run-listings.ts` */
const PUBLISHED = day('2024-11-09');
const coins = loadPanel();
const phases = btcPhases();
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;

function shorts(name: string, all: readonly Short[]): void {
  const net = all.map((s) => s.net);
  if (net.length === 0) return;
  console.log(
    `${name.padEnd(14)} n ${String(net.length).padStart(4)}  net mean ${pct(mean(net), 2).padStart(8)} median ${pct(middle(net), 2).padStart(8)}  t ${((mean(net) / std(net)) * Math.sqrt(net.length)).toFixed(2).padStart(5)}  wins ${pct(net.filter((x) => x > 0).length / net.length, 0)}  coin ${pct(mean(all.map((s) => s.coin)), 2)}  funding ${pct(mean(all.map((s) => s.funding)), 2)}  worst ${pct(Math.min(...net), 0)}`,
  );
}

const show = (name: string, o: ListingOptions) => {
  const r = listings(coins, 'BTCUSDT', o);
  console.log(line(`${name}, all`, r.series));
  console.log(line(`${name}, after`, between(r.series, PUBLISHED)));
  shorts('  after', r.shorts.filter((s) => dateOf(s.opened) >= PUBLISHED));
  return r;
};

const r = listings(coins, 'BTCUSDT', MAIN);
report(r.series, r.book.days, phases, PUBLISHED);
save('listings', { series: r.series, days: r.book.days });
console.log(`shorts ${r.shorts.length}, skipped ${r.skipped}`);
shorts('all', r.shorts);
shorts('after', r.shorts.filter((s) => dateOf(s.opened) >= PUBLISHED));
for (const year of [2021, 2022, 2023, 2024, 2025, 2026]) shorts(String(year), r.shorts.filter((s) => yearOf(dateOf(s.opened)) === year));
for (const phase of ['bull', 'range', 'bear'] as const) shorts(phase, r.shorts.filter((s) => phases.get(dateOf(s.opened)) === phase));
console.log('worst', [...r.shorts].sort((a, b) => a.net - b.net).slice(0, 8).map((s) => `${s.symbol} ${new Date(dateOf(s.opened)).toISOString().slice(0, 10)} ${pct(s.net, 0)}`).join(', '));
const hard = show('costs x2', { ...MAIN, costs: 2 });
save('listings-twice', { series: hard.series, days: hard.book.days });
show('no costs', { ...MAIN, costs: 0 });
show('14 days', { ...MAIN, hold: 14 });
show('30 days', { ...MAIN, hold: 30 });
show('without hedge', { ...MAIN, hedge: false });
show('third close', { ...MAIN, entry: 2 });
show('stop +50%', { ...MAIN, stop: 0.5 });
const best = (from: number) => new Set([...r.shorts].filter((s) => s.opened >= from).sort((a, b) => b.net - a.net).slice(0, 3).map((s) => s.symbol));
const trimmed = (skip: ReadonlySet<string>) => new Map([...coins].filter(([s]) => !skip.has(s)));
for (const [name, from] of [['all', 0], ['after', indexOf('2024-11-09')]] as const) {
  const less = listings(trimmed(best(from)), 'BTCUSDT', MAIN).series;
  console.log(line(`without the best 3 (${name}), all`, less));
  console.log(line(`without the best 3 (${name}), after`, between(less, PUBLISHED)));
}
