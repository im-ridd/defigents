import { averageOf as average, eightBots, group, read } from './bench.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { btcPhases } from './report.ts';
import { between, byRegime, byYear, correlation, DAY, day, figures, line, mean, pct, std, weekly, type Daily } from './stats.ts';

/** The strategies already in the Lab against every candidate: years, phases, correlation, and a quarter of the risk. */
const FROM = day('2021-01-01');
const trend = group('trend-following', ['BTC', 'ETH']);
const breakout = group('breakout', ['BTC', 'ETH', 'SOL']);
const levels = group('support-resistance', ['BTC', 'ETH', 'SOL']);
const eight = eightBots();
const closes = dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY));
const btc: Daily = closes.slice(1).map(([t, c], i) => [t, c / closes[i]![1] - 1]);
const usdc: Daily = btc.map(([t]) => [t, 1.044 ** (1 / 365) - 1]);

const candidates: [string, string, string][] = [
  ['A funding between coins', 'result-carry', '2024-01-01'],
  ['B trend basket', 'result-trend', '2025-04-04'],
  ['C equity-index rebound', 'result-ibs', '2013-05-13'],
  ['D short new listings', 'result-listings', '2024-11-09'],
  ['E grid in ranges', 'result-grid', '2025-06-13'],
];
const extra = process.argv.slice(2).map((name): [string, string, string] => [name, `result-${name}`, '2024-01-01']);
const phase = btcPhases();
const cut = (s: Daily) => between(s, FROM);
const row = (name: string, s: Daily) => {
  const years = byYear(cut(s));
  const phases = byRegime(cut(s), phase);
  console.log(line(name, cut(s)));
  console.log('   years', [...years].map(([y, f]) => `${y} ${pct(f.total)} (${pct(-f.drawdown)})`).join('  '));
  console.log('   phases a year', Object.entries(phases).map(([p, f]) => `${p} ${pct(f.annual)} (${pct(-f.drawdown)})`).join('  '));
};
for (const [name, s] of [['BTC held', btc], ['USDC deposit', usdc], ['trend following', trend], ['breakout', breakout], ['support & resistance', levels], ['the eight bots', eight]] as const) row(name, s);

/** `share` of the risk to the new one: each series is first brought to 10% of volatility a year. */
function mix(base: Daily, other: Daily, share: number): Daily {
  const own = new Map(other);
  const days = base.filter(([t]) => own.has(t));
  const scale = (v: number[]) => 0.1 / (std(v) * Math.sqrt(365));
  const [a, b] = [scale(days.map(([, r]) => r)), scale(days.map(([t]) => own.get(t)!))];
  return days.map(([t, r]) => [t, (1 - share) * a * r + share * b * own.get(t)!]);
}
const atTen = (s: Daily): Daily => {
  const k = 0.1 / (std(s.map(([, r]) => r)) * Math.sqrt(365));
  return s.map(([t, r]) => [t, r * k]);
};

const three = [['trend', trend], ['breakout', breakout], ['levels', levels]] as const;
console.log('\nweekly correlation:', three.flatMap(([a, x], i) => three.slice(i + 1).map(([b, y]) => `${a}-${b} ${correlation(cut(x), cut(y)).toFixed(2)}`)).join(', '));
const sameRisk = average(three.map(([, s]) => atTen(cut(s))));
row('three strategies, same risk each', sameRisk);
row('  as above, at 10% volatility', atTen(sameRisk));
row('  the eight, at 10% volatility', atTen(cut(eight)));

console.log('\ncandidate: weekly correlation with the eight, with each strategy, with BTC; in the worst quarter of the weeks of the eight');
for (const [name, file, published] of [...candidates, ...extra]) {
  const s = cut(read(file));
  row(name, s);
  const w = weekly(cut(eight));
  const own = weekly(s);
  const bad = [...w].sort((x, y) => x[1] - y[1]).slice(0, Math.floor(w.size / 4)).filter(([k]) => own.has(k));
  console.log(
    `   correlation ${correlation(s, cut(eight)).toFixed(2)} (trend ${correlation(s, cut(trend)).toFixed(2)}, breakout ${correlation(s, cut(breakout)).toFixed(2)}, levels ${correlation(s, cut(levels)).toFixed(2)}, BTC ${correlation(s, cut(btc)).toFixed(2)}); mean week in the worst quarter of the eight: ${pct(mean(bad.map(([k]) => own.get(k)!)), 2)} against ${pct(mean(bad.map(([, v]) => v)), 2)}`,
  );
  for (const [label, from] of [['since 2021', FROM], ['after publication', Math.max(FROM, day(published))]] as const) {
    const [alone, both] = [atTen(mix(between(eight, from), s, 0)), atTen(mix(between(eight, from), s, 0.25))].map(figures);
    console.log(`   ${label}, same volatility of 10%: the eight Sharpe ${alone!.sharpe.toFixed(2)} dd ${pct(-alone!.drawdown)} → with a quarter Sharpe ${both!.sharpe.toFixed(2)} dd ${pct(-both!.drawdown)}`);
  }
}

const [carry, ibs] = [cut(read('result-carry-stop')), cut(read('result-ibs'))];
const both = average([atTen(carry), atTen(ibs)]);
for (const [name, other, share] of [['A with stop, a quarter', carry, 0.25], ['C, a quarter', ibs, 0.25], ['A and C, a quarter each', both, 0.5 / (0.5 + 0.5 * Math.SQRT2)]] as const) {
  row(`the eight + ${name}`, atTen(mix(cut(eight), other, share)));
}

// The three bots on BTC that run in paper since 2026-12-23, alone and with a quarter of the risk to A.
const running = cut(average(['trend-following', 'breakout', 'support-resistance'].map((name) => read(`existing-${name}-BTC`))));
row('the three on BTC', running);
row('  as above, at 10% volatility', atTen(running));
row('  + A with stop, a quarter', atTen(mix(running, carry, 0.25)));
console.log(`   weekly correlation of the three on BTC with A with stop ${correlation(running, carry).toFixed(2)}`);
