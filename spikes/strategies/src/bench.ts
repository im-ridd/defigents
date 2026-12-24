import { readFileSync } from 'node:fs';
import { between, correlation, day, figures, pct, std, type Daily, type Figures } from './stats.ts';

/** The strategies already in the Lab, as run by the real engine (`existing.ts`): what every new idea is compared with. */
export const read = (name: string): Daily => {
  const data = JSON.parse(readFileSync(new URL(`../output/${name}.json`, import.meta.url), 'utf8'));
  return Array.isArray(data) ? data : data.series;
};

export function averageOf(parts: readonly Daily[]): Daily {
  const maps = parts.map((p) => new Map(p));
  const days = [...new Set(parts.flatMap((p) => p.map(([t]) => t)))].sort((a, b) => a - b);
  return days.map((t) => {
    const there = maps.filter((m) => m.has(t));
    return [t, there.reduce((s, m) => s + m.get(t)!, 0) / there.length];
  });
}

export const group = (strategy: string, coins: readonly string[]): Daily => averageOf(coins.map((c) => read(`existing-${strategy}-${c}`)));

export const eightBots = (): Daily =>
  averageOf([
    ...['BTC', 'ETH'].map((c) => read(`existing-trend-following-${c}`)),
    ...['breakout', 'support-resistance'].flatMap((s) => ['BTC', 'ETH', 'SOL'].map((c) => read(`existing-${s}-${c}`))),
  ]);

/** The same series with a volatility of 10% a year. */
export const atTen = (s: Daily): Daily => s.map(([t, r]) => [t, (r * 0.1) / (std(s.map(([, x]) => x)) * Math.sqrt(365))]);

/** Since 2021, a quarter of the risk to an idea and the rest to the eight bots, everything at the same volatility. */
export function withTheBots(idea: Daily): { linked: number; alone: Figures; together: Figures } {
  const [eight, s] = [between(eightBots(), day('2021-01-01')), between(idea, day('2021-01-01'))];
  const known = new Map(s);
  const other = new Map(atTen(s));
  const mine = atTen(eight.filter(([t]) => known.has(t)));
  const together = figures(atTen(mine.map(([t, r]) => [t, 0.75 * r + 0.25 * (other.get(t) ?? 0)])));
  return { linked: correlation(s, eight), alone: figures(atTen(mine)), together };
}
export function besideTheBots(idea: Daily): string {
  const { linked, alone, together } = withTheBots(idea);
  return `correlation ${linked.toFixed(2).padStart(5)}   Sharpe ${alone.sharpe.toFixed(2)} → ${together.sharpe.toFixed(2)}   fall ${pct(-alone.drawdown)} → ${pct(-together.drawdown)}`;
}
