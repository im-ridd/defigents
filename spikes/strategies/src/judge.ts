import type { DayLog } from './book.ts';
import { drawdown, pct, type Daily } from './stats.ts';

/** How spread out a few weeks of a simulated strategy are: what a paper trial can show, and what is worse than usual. */
export function judge(name: string, series: Daily, days: readonly DayLog[]): void {
  const rows = series.map(([, x], k) => ({ x, net: -days[k]!.funding - days[k]!.costs }));
  const at = (v: number[], p: number) => pct([...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))]!);
  const share = (v: number[], test: (x: number) => boolean) => pct(v.filter(test).length / v.length, 0);
  for (const weeks of [4, 13, 26]) {
    const spans = [];
    for (let i = 0; i + weeks * 7 <= rows.length; i += 7) spans.push(rows.slice(i, i + weeks * 7));
    const total = spans.map((s) => s.reduce((v, r) => v * (1 + r.x), 1) - 1);
    const net = spans.map((s) => s.reduce((v, r) => v + r.net, 0));
    const fall = spans.map((s) => -drawdown(s.map((r) => r.x)));
    const deposit = 1.044 ** (weeks / 52) - 1;
    console.log(
      `${name}, ${weeks} weeks: result, worst 5% ${at(total, 0.05)}, half ${at(total, 0.5)}, above a deposit ${share(total, (x) => x > deposit)};` +
        ` funding less costs, worst 5% ${at(net, 0.05)}, half ${at(net, 0.5)}, below zero ${share(net, (x) => x < 0)}; deepest fall, half ${at(fall, 0.5)}, worst 5% ${at(fall, 0.05)}`,
    );
  }
}
