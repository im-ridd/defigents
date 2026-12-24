import { hasHours, HOUR, loadHours } from './hourly.ts';
import { DAYS, dateOf, indexOf, loadPanel, median, trades, window, type Coin } from './panel.ts';
import { average } from './report.ts';
import { ladder, MAIN, type Prices } from './run-options.ts';
import { between, byYear, DAY, day, line, pct, type Daily } from './stats.ts';

/**
 * Idea P on the coins one would have picked at the time, a check decided after the results: BTC, ETH and SOL are three
 * survivors. Every January 1st the ten perps traded the most, delisted ones included. `node src/run-ladder-coins.ts`
 */
const panel = loadPanel();
const YEARS = [2021, 2022, 2023, 2024, 2025, 2026];
const plain = (symbol: string) => symbol.replace('#2', '');

function hours(c: Coin, from: number, to: number): Prices {
  const { first, rows } = loadHours(plain(c.symbol));
  const out: number[] = [];
  const funding = new Map<number, number>();
  for (let k = 0; k < rows.length / 5; k++) {
    const t = first + k * HOUR;
    if (t < from || t >= to || Number.isNaN(rows[k * 5])) continue;
    out.push(t, ...rows.subarray(k * 5, k * 5 + 5));
    funding.set(t, (c.funding[Math.floor((t - dateOf(0)) / DAY)] || 0) / 24);
  }
  const major = ['BTCUSDT', 'ETHUSDT'].includes(c.symbol);
  return { coin: c.symbol, raw: Float64Array.from(out), funding, bps: major ? 6.5 : 8.5 };
}

const three = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((s) => ladder(hours(panel.get(s)!, day('2020-01-01'), dateOf(DAYS)), MAIN));
console.log(line('BTC, ETH and SOL on hourly candles', average(three).series));
console.log(line('   since 2024', between(average(three).series, day('2024-01-01'))));

const all: Daily = [];
for (const year of YEARS) {
  const i = indexOf(`${year}-01-01`);
  const top = [...panel.values()]
    .filter((c) => i - c.first >= 60 && trades(c, i) && hasHours(plain(c.symbol)))
    .map((c) => ({ c, volume: median(window(c.volume, i, 30)) }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 10);
  const runs = top.map(({ c }) => ({ name: c.symbol.replace('USDT', ''), ...ladder(hours(c, dateOf(i), day(`${year + 1}-01-01`)), MAIN) }));
  const grown = (s: Daily) => s.reduce((v, [, r]) => v * (1 + r), 1) - 1;
  console.log(year, runs.map((r) => `${r.name} ${pct(grown(r.series), 0)}${r.stops ? ` (${r.stops} stops)` : ''}`).join(', '));
  all.push(...average(runs).series);
}
console.log(line('ten most traded, chosen every January', all));
console.log(line('   since 2024', between(all, day('2024-01-01'))));
console.log('years', [...byYear(all)].map(([y, f]) => `${y} ${pct(f.total)} (${pct(-f.drawdown)})`).join('  '));
