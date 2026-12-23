import type { ReturnCurve, SavedStrategyResults, StrategyResults } from '@defigents/api-contract';
import { addDecimals, decimal, divideDecimals, subtractDecimals, type DecimalString } from '@defigents/core';
import type { RunCurveRow } from '@defigents/db';
import type { RunMode } from '@defigents/strategies';
import { z } from 'zod';

/**
 * The curves of a strategy's results in the catalog (Agents 4-9): how much each made since its
 * start, day by day, as a share of what it started with. The operator's bots of a mode count as one
 * and leave no amount behind: everyone reads the catalog.
 */

/** The last equity of a bot on a day (UTC). */
export interface BotDay {
  readonly bot: string;
  readonly mode: RunMode;
  readonly budget: string;
  readonly day: string;
  readonly equity: string;
}

const DAY_MS = 86_400_000;
/** Enough for a chart; a longer curve keeps one day every so many. */
export const MAX_CURVE_POINTS = 120;
const RATIO_PLACES = 4;
const ZERO = decimal('0');

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function share(value: DecimalString, of: DecimalString): number {
  return Number(divideDecimals(value, of, RATIO_PLACES) ?? '0');
}

/** At most `MAX_CURVE_POINTS` of the points, evenly apart, the first and the last included. */
export function thinned(curve: ReturnCurve): ReturnCurve {
  const last = curve.length - 1;
  if (curve.length <= MAX_CURVE_POINTS) return curve;
  const picked = new Set(
    Array.from({ length: MAX_CURVE_POINTS }, (_, i) => Math.round((i * last) / (MAX_CURVE_POINTS - 1))),
  );
  return curve.filter((_, i) => picked.has(i));
}

const reportCurve = z.array(z.object({ time: z.number(), equity: z.string() }));

/** The verification's curve of a backtest; each point closes the day before its instant. */
export function backtestCurve({ curve, startEquity }: Pick<RunCurveRow, 'curve' | 'startEquity'>): ReturnCurve {
  const points = reportCurve.safeParse(curve);
  if (!points.success || startEquity === null) return [];
  const start = decimal(startEquity);
  // Two points on a day (the period ends within it): the later one stands.
  const byDay = new Map(
    points.data.map((p) => [dayOf(p.time - 1), share(subtractDecimals(decimal(p.equity), start), start)]),
  );
  return thinned([...byDay].map(([day, value]) => ({ day, value })));
}

/**
 * The bots of a mode as one: their results so far over `budget`, all their budgets together, so the
 * curve ends at the result shown next to it. A stopped bot keeps its last result.
 */
export function botsCurve(days: readonly BotDay[], budget: string): ReturnCurve {
  const dates = [...new Set(days.map((d) => d.day))].toSorted((a, b) => a.localeCompare(b, 'en'));
  const [first] = dates;
  if (first === undefined) return [];
  const byDate = Map.groupBy(days, (d) => d.day);
  const results = new Map<string, DecimalString>();
  const curve = dates.map((day) => {
    for (const d of byDate.get(day) ?? []) {
      results.set(d.bot, subtractDecimals(decimal(d.equity), decimal(d.budget)));
    }
    return { day, value: share([...results.values()].reduce(addDecimals, ZERO), decimal(budget)) };
  });
  return thinned([{ day: dayOf(Date.parse(first) - DAY_MS), value: 0 }, ...curve]);
}

const runMarket = z.object({ market: z.string() });

/** The results with their curves: a backtest's from the very run its figures are of. */
export function withCurves(
  results: StrategyResults,
  backtests: readonly RunCurveRow[],
  days: readonly BotDay[],
): SavedStrategyResults {
  const curveOf = (market: string, ranAt: string): ReturnCurve => {
    const run = backtests.find(
      (r) => runMarket.safeParse(r.params).data?.market === market && r.createdAt.toISOString() === ranAt,
    );
    return run === undefined ? [] : backtestCurve(run);
  };
  const botsOf = (mode: RunMode): ReturnCurve =>
    botsCurve(
      days.filter((d) => d.mode === mode),
      results[mode].budget,
    );
  return {
    backtests: results.backtests.map((b) => ({ ...b, curve: curveOf(b.market, b.ranAt) })),
    paper: { ...results.paper, curve: botsOf('paper') },
    live: { ...results.live, curve: botsOf('live') },
  };
}
