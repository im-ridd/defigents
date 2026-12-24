import { dailyCloses, fiveMinutes, hourlyFunding, minutesInRanges, resample } from './candles.ts';
import { grid, type GridOptions } from './grid.ts';
import { average, btcPhases, report, save } from './report.ts';
import { between, DAY, day, figures, line, pct, regimes, type Daily } from './stats.ts';

/** Candidate E: `node src/run-grid.ts main`, `neighbours`, or `minutes` (one-minute candles, both paths). */
const PUBLISHED = day('2025-06-13');
const START = day('2020-01-01');
const MAIN: GridOptions = { step: 0.01, levels: 3, phases: ['range'], limitBps: 1.5, marketBps: 0 };
const coins = ['BTC', 'ETH', 'SOL'].map((coin) => {
  const raw = fiveMinutes(coin);
  return { coin, raw, funding: hourlyFunding(coin), phase: regimes(dailyCloses(coin, resample(raw, DAY))), market: coin === 'SOL' ? 8.5 : 6.5 };
});

function run(o: GridOptions, costs = 1, markets = coins) {
  const parts = markets.map((c) => ({ coin: c.coin, ...grid(c.raw, c.funding, c.phase, START, { ...o, limitBps: o.limitBps * costs, marketBps: c.market * costs }) }));
  return { parts: parts.map((p) => ({ ...p, days: p.book.days })), ...average(parts.map((p) => ({ series: p.series, days: p.book.days }))) };
}

if (process.argv[2] === 'neighbours') {
  const all: Phases = ['bull', 'range', 'bear'];
  const variants: [string, GridOptions][] = [0.005, 0.01, 0.015, 0.02].flatMap((step) =>
    [2, 3, 5].map((levels): [string, GridOptions] => [`step ${step * 100}% levels ${levels}`, { ...MAIN, step, levels }]),
  );
  variants.push(['no phase filter', { ...MAIN, phases: all }]);
  for (const [name, o] of variants) {
    const r = run(o);
    console.log(line(`${name}, all`, r.series));
    console.log(line(`${name}, after`, between(r.series, PUBLISHED)));
  }
} else if (process.argv[2] === 'minutes') {
  // The days left out have no grid: their return is zero, so the year is counted on all the days since 2020.
  const minutes = coins.map((c) => ({ ...c, raw: minutesInRanges(c.coin) }));
  const whole = (s: Daily): Daily => {
    const known = new Map(s);
    return Array.from({ length: (day('2026-12-23') - START) / DAY }, (_, i) => [START + i * DAY, known.get(START + i * DAY) ?? 0]);
  };
  const variants: [string, GridOptions][] = [
    ['step 1%, levels 3', MAIN],
    ['step 1%, levels 5', { ...MAIN, levels: 5 }],
    ['step 2%, levels 3', { ...MAIN, step: 0.02 }],
    ['step 2%, levels 5', { ...MAIN, step: 0.02, levels: 5 }],
  ];
  for (const [name, o] of variants) {
    for (const farFirst of [false, true]) {
      const series = whole(run({ ...o, farFirst }, 1, minutes).series);
      const label = `${name}, ${farFirst ? 'farthest' : 'nearest'} first`;
      console.log(line(`${label}, all`, series));
      console.log(line(`${label}, after`, between(series, PUBLISHED)));
    }
  }
  const free = whole(run(MAIN, 0, minutes).series);
  console.log(line('step 1%, levels 3, no costs, all', free));
} else {
  const r = run(MAIN);
  report(r.series, r.days, btcPhases(), PUBLISHED);
  save('grid', { series: r.series, days: r.days });
  for (const p of r.parts) {
    console.log(line(p.coin, p.series), `orders ${p.orders} breaks ${p.breaks} active ${p.active}d`);
    console.log(line(`${p.coin} after`, between(p.series, PUBLISHED)));
  }
  const hard = run(MAIN, 2);
  save('grid-twice', { series: hard.series, days: hard.days });
  console.log(line('costs x2, all', hard.series));
  console.log(line('costs x2, after', between(hard.series, PUBLISHED)));
  const far = run({ ...MAIN, farFirst: true }).series;
  console.log(line('farthest extreme first, all', far));
  const free = run(MAIN, 0).series;
  console.log(line('no costs, all', free));
  console.log(line('no costs, after', between(free, PUBLISHED)), pct(figures(free).total));
}
type Phases = GridOptions['phases'];
