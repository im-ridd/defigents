import type { DayLog } from './book.ts';
import { average, calendar, ibs, MAIN, PUBLISHED, sessions, type IbsOptions } from './ibs.ts';
import { save } from './report.ts';
import { between, byRegime, byYear, day, figures, line, pct, regimes, type Daily } from './stats.ts';

/** Candidate C: the main version, its neighbours, doubled costs, years and market phases. */
const markets = { SPY: await sessions('SPY'), QQQ: await sessions('QQQ') };
const START = day('1999-03-11');

function run(o: IbsOptions): { series: Daily; days: DayLog[]; trades: { t: number; net: number }[]; held: number } {
  const [a, b] = [ibs(markets.SPY, o), ibs(markets.QQQ, o)];
  return {
    series: calendar(average([a.series, b.series], START)),
    days: [...a.days, ...b.days].map((d) => ({ ...d, costs: d.costs / 2, funding: d.funding / 2 })),
    trades: [...a.trades, ...b.trades].filter((t) => t.t >= START).sort((x, y) => x.t - y.t),
    held: (a.held + b.held) / 2,
  };
}

const show = (name: string, o: IbsOptions) => {
  const r = run(o);
  console.log(line(`${name}, all`, r.series));
  console.log(line(`${name}, before 2013-05`, between(r.series, 0, PUBLISHED)));
  console.log(line(`${name}, after`, between(r.series, PUBLISHED)));
  return r;
};

const main = show('main (2x)', MAIN);
const after = main.trades.filter((t) => t.t >= PUBLISHED);
console.log(`trades ${main.trades.length}, after publication ${after.length} (${(after.length / 13.6).toFixed(0)} a year on two markets)`);
console.log(`mean trade ${pct(after.reduce((s, t) => s + t.net, 0) / after.length, 2)}, wins ${pct(after.filter((t) => t.net > 0).length / after.length)}, held ${pct(main.held)}, worst ${pct(Math.min(...main.trades.map((t) => t.net)))}`);
show('size 1x', { ...MAIN, size: 1 });
show('size 3x', { ...MAIN, size: 3 });
const hard = show('costs x2, funding x2', { ...MAIN, bps: 3, funding: 0.11 });
show('no costs', { ...MAIN, bps: 0, funding: 0 });
for (const threshold of [0.05, 0.15, 0.2]) show(`threshold ${threshold}`, { ...MAIN, threshold });
show('above the 200-day average', { ...MAIN, aboveAverage: true });
for (const name of ['SPY', 'QQQ'] as const) {
  const one = calendar(ibs(markets[name], MAIN).series);
  console.log(line(`${name} alone, after`, between(one, PUBLISHED)));
}
console.log('\nyear  net  dd  trades');
for (const [y, f] of byYear(main.series)) {
  console.log(y, pct(f.total), pct(-f.drawdown), main.trades.filter((t) => new Date(t.t).getUTCFullYear() === y).length);
}
const own = regimes(markets.SPY.map((s) => [s.t, s.c]));
const phases = byRegime(between(main.series, PUBLISHED), own);
console.log('\nphase of the S&P 500 after publication', Object.entries(phases).map(([k, f]) => `${k} ${f.days}d total ${pct(f.total)} annual ${pct(f.annual)}`).join(' | '));
const best = [...byYear(between(main.series, PUBLISHED))].sort((a, b) => b[1].total - a[1].total).slice(0, 3).map(([y]) => y);
const without = between(main.series, PUBLISHED).filter(([t]) => !best.includes(new Date(t).getUTCFullYear()));
console.log(`without the best three years (${best.join(', ')}): annual ${pct(figures(without).annual)}`);
const known = (r: { days: DayLog[] }) => r.days.filter((d) => d.t >= START);
save('ibs', { series: main.series, days: known(main) });
save('ibs-twice', { series: hard.series, days: known(hard) });
