import type { BotMode, CatalogBacktest, CatalogRun, CatalogStrategy, ReturnCurve } from '@defigents/api-contract';
import { percent } from './ratios.ts';

/** The users' catalog of strategies (Agents 4-9): how each did, and how it trades, in words. */

export const PAST_RESULTS = 'Past results do not guarantee future ones.';

export type ResultKind = 'backtest' | BotMode;

export const RESULT_LABEL: Readonly<Record<ResultKind, string>> = {
  backtest: 'Backtest',
  paper: 'Paper',
  live: 'Live',
};

/** Where the figures of each kind come from. */
export const RESULT_NOTE: Readonly<Record<ResultKind, string>> = {
  backtest: 'On past prices the strategy was not tuned on, with fees, slippage and funding.',
  paper: 'Our own bots with simulated money, at the live price and with the same costs.',
  live: 'Our own bots with real funds, after fees and funding.',
};

export interface ShownResult {
  /** Ratios: 0.12 = 12%. */
  readonly totalReturn: number;
  readonly maxDrawdown: number | null;
  readonly trades: number;
  /** Share of the closed positions that made money; null without any. */
  readonly won: number | null;
  /** Only the backtests have it. */
  readonly sharpe: number | null;
  /** Days run, for the bots; the backtests say it with their curve. */
  readonly days: number | null;
  readonly curve: ReturnCurve;
}

/** The deepest fall from a peak along a curve of returns, as a ratio; null without a curve. */
export function curveDrawdown(curve: ReturnCurve): number | null {
  if (curve.length < 2) return null;
  let peak = 0;
  let deepest = 0;
  for (const { value } of curve) {
    const capital = 1 + value;
    peak = Math.max(peak, capital);
    if (peak > 0) deepest = Math.max(deepest, 1 - capital / peak);
  }
  return deepest;
}

function ofBacktest(run: CatalogBacktest): ShownResult {
  const { totalReturn, maxDrawdown, trades, winRate, sharpe, curve } = run;
  return { totalReturn, maxDrawdown, trades, won: winRate, sharpe, days: null, curve };
}

function ofRun({ totalReturn, trades, wins, days, curve }: CatalogRun): ShownResult {
  const won = trades === 0 ? null : wins / trades;
  return { totalReturn, maxDrawdown: curveDrawdown(curve), trades, won, sharpe: null, days, curve };
}

/** The markets with a backtest, in the strategy's own order. */
export function testedMarkets({ markets, results }: CatalogStrategy): string[] {
  return markets.filter((market) => results?.backtests.some((run) => run.market === market));
}

/** What a kind of result says of the strategy; the backtests are one per market. Null when there is none. */
export function shownResult(strategy: CatalogStrategy, kind: ResultKind, market?: string): ShownResult | null {
  const { results } = strategy;
  if (results === null) return null;
  if (kind !== 'backtest') {
    const run = results[kind];
    return run === null ? null : ofRun(run);
  }
  const wanted = market ?? testedMarkets(strategy)[0];
  const run = results.backtests.find((b) => b.market === wanted);
  return run === undefined ? null : ofBacktest(run);
}

/** The points of a chart: each day at noon UTC, so it reads as that day in most time zones. */
export function curvePoints(curve: ReturnCurve): { ts: string; value: string }[] {
  return curve.map(({ day, value }) => ({ ts: `${day}T12:00:00.000Z`, value: String(value) }));
}

const UNIT: Readonly<Record<string, string>> = { m: 'minute', h: 'hour', d: 'day' };

/** `4h` → "Every 4 hours". */
export function everyCandle(timeframe: string): string {
  const [, count = '', unit = ''] = /^(\d+)([mhd])$/.exec(timeframe) ?? [];
  const name = UNIT[unit];
  if (name === undefined) return `On ${timeframe} candles`;
  return count === '1' ? `Every ${name}` : `Every ${count} ${name}s`;
}

const PHASE: Readonly<Record<CatalogStrategy['phases'][number], string>> = {
  bull: 'rising',
  range: 'sideways',
  bear: 'falling',
};

const oneOf = new Intl.ListFormat('en-US', { type: 'disjunction' });

const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** The facts of a strategy at its own risk level: where, when and with how much at stake. */
export function howItTrades(strategy: CatalogStrategy): { label: string; value: string }[] {
  const { markets, timeframe, phases, limits, risk, sides } = strategy;
  const { perTrade, leverage } = limits.risk[risk];
  const direction = sides.includes('both') ? 'Long and short' : `${capital(sides.join(' or '))} only`;
  return [
    { label: 'Markets', value: `${oneOf.format(markets)} perps` },
    { label: 'Decides', value: everyCandle(timeframe) },
    { label: 'Direction', value: direction },
    ...(phases.length === 0
      ? []
      : [{ label: 'Works best', value: `${capital(oneOf.format(phases.map((p) => PHASE[p])))} markets` }]),
    ...(perTrade === null ? [] : [{ label: 'Risk per trade', value: `About ${percent(perTrade)} of the budget` }]),
    { label: 'Leverage', value: `Up to ${String(leverage)}x` },
    {
      label: 'Stops opening after',
      value: `−${percent(limits.dailyLoss)} in a day, −${percent(limits.totalLoss)} in all`,
    },
  ];
}

export function strategyHref({ id, version }: Pick<CatalogStrategy, 'id' | 'version'>): string {
  return `/agents/strategy?${new URLSearchParams({ id, v: String(version) }).toString()}`;
}
