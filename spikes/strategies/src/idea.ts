import { writeFileSync } from 'node:fs';
import { eightBots } from './bench.ts';
import type { Run } from './market.ts';
import { btcPhases } from './report.ts';
import { between, byRegime, byYear, correlation, day, drawdown, figures, line, pct, total, tStat, type Daily } from './stats.ts';

/** Second round: every idea goes through the same seven conditions, written in the document before the first result. */
export interface Idea {
  letter: string;
  name: string;
  /** First day after the data of the source: what counts the most. */
  from: string;
  main: Run;
  twice: Run;
  neighbours: [string, Run][];
  /** The main version without its best three coins; when it trades three coins or fewer the best three years go. */
  without?: Daily;
}

/** The share of the capital that brings the deepest fall to 25%: whoever fails only for its size deserves a second look. */
function sized(series: Daily): { size: number; series: Daily } {
  let [low, high] = [0, 1];
  for (let step = 0; step < 30; step++) {
    const size = (low + high) / 2;
    if (drawdown(series.map(([, r]) => r * size)) > 0.25) high = size;
    else low = size;
  }
  return { size: low, series: series.map(([t, r]) => [t, r * low]) };
}

const DEPOSIT = 0.052;
const SINCE = day('2021-01-01');

function withoutBestYears(series: Daily): Daily {
  const best = [...byYear(series)].sort((a, b) => b[1].total - a[1].total).slice(0, 3).map(([y]) => y);
  return series.filter(([t]) => !best.includes(new Date(t).getUTCFullYear()));
}

export function judgeIdea(idea: Idea): void {
  const { main, twice, neighbours } = idea;
  const from = day(idea.from);
  const after = (s: Daily) => figures(between(s, from));
  const all = figures(main.series);
  const phases = byRegime(between(main.series, SINCE), btcPhases());
  const near = neighbours.map(([name, run]) => ({ name, annual: after(run.series).annual, drawdown: figures(run.series).drawdown }));
  const good = near.filter((n) => n.annual > DEPOSIT).length;
  const linked = correlation(between(main.series, SINCE), between(eightBots(), SINCE));
  const rest = idea.without ? after(idea.without).annual : figures(withoutBestYears(main.series)).annual;
  const checks: [string, string, boolean][] = [
    ['1 at least 8% a year after the source', pct(after(main.series).annual), after(main.series).annual >= 0.08],
    ['2 deepest fall under 25%', pct(-all.drawdown), all.drawdown < 0.25],
    ['3 over 5.2% with double costs', pct(after(twice.series).annual), after(twice.series).annual > DEPOSIT],
    ['4 correlation with the eight bots under 0.3', linked.toFixed(2), linked < 0.3],
    ['5 two thirds of the neighbours over 5.2%', `${good} of ${near.length}`, good >= (near.length * 2) / 3],
    ['6 positive without the best three', pct(rest), rest > 0],
    ['7 t of at least 2', tStat(main.series).toFixed(2), tStat(main.series) >= 2],
  ];
  const years = [...byYear(main.series)].map(([y, f]) => ({ year: y, total: f.total, drawdown: f.drawdown, twice: total(twice.series.filter(([t]) => new Date(t).getUTCFullYear() === y).map(([, r]) => r)) }));
  const sum = (key: 'orders' | 'costs' | 'funding') => (main.days.reduce((s, d) => s + d[key], 0) / Math.max(1, main.days.length)) * 365;

  console.log(`\n${idea.letter}. ${idea.name}, counted from ${idea.from}`);
  console.log(line('whole period', main.series));
  console.log(line('after the source', between(main.series, from)));
  console.log(line('double costs, after', between(twice.series, from)));
  console.log(`a year: orders ${sum('orders').toFixed(0)}, costs ${pct(-sum('costs'))}, funding ${pct(-sum('funding'))}`);
  console.log('years', years.map((y) => `${y.year} ${pct(y.total)} (${pct(-y.drawdown)})`).join('  '));
  console.log('phases a year', Object.entries(phases).map(([p, f]) => `${p} ${pct(f.annual)} (${pct(-f.drawdown)})`).join('  '));
  for (const [name, run] of neighbours) console.log(line(`  ${name}, after`, between(run.series, from)));
  for (const [name, value, passed] of checks) console.log(`${passed ? 'yes' : ' no'}  ${name}: ${value}`);
  const doubled = main.series.map(([t, r]): [number, number] => [t, r * 2]);
  if (all.drawdown < 0.12) console.log(line('twice the capital, after', between(doubled, from)), 'whole dd', pct(-drawdown(doubled.map(([, r]) => r))));

  const small = all.drawdown > 0.25 ? sized(main.series) : null;
  if (small) console.log(line(`${pct(small.size, 0)} of the capital, after`, between(small.series, from)), '(deepest fall of the whole period 25%)');

  const value = {
    letter: idea.letter, name: idea.name, from: idea.from, start: main.series[0]![0], end: main.series.at(-1)![0],
    all, after: after(main.series), twice: after(twice.series), t: tStat(main.series), tAfter: tStat(between(main.series, from)),
    linked, near, rest, years, phases, orders: sum('orders'), costs: sum('costs'), funding: sum('funding'),
    passed: checks.map(([, , ok]) => ok), double: all.drawdown < 0.12 ? { ...after(doubled), whole: drawdown(doubled.map(([, r]) => r)) } : null,
    small: small && { size: small.size, ...after(small.series) },
  };
  writeFileSync(new URL(`../output/second-${idea.letter}.json`, import.meta.url), JSON.stringify(value));
  writeFileSync(new URL(`../output/result-second-${idea.letter}.json`, import.meta.url), JSON.stringify({ series: main.series, days: main.days, twice: twice.series }));
}
