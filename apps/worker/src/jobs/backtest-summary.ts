import { roundDecimal, type DecimalString } from '@defigents/core';
import type { BacktestReport, Metrics, PhaseMetrics, SegmentReport } from '@defigents/strategies';

/** A backtest's report in a few lines of text, for the command line (Agents 4-5). */

const percent = (value: number | null): string => (value === null ? '—' : `${(value * 100).toFixed(2)}%`);
const ratio = (value: number | null): string => (value === null ? '—' : value.toFixed(2));
const usd = (value: DecimalString): string => roundDecimal(value, 2);
const day = (time: number): string => new Date(time).toISOString().slice(0, 10);

function figures(m: Metrics | PhaseMetrics): string {
  return [
    `return ${percent(m.totalReturn)}`,
    `max drawdown ${percent(m.maxDrawdown)}`,
    `Sharpe ${ratio(m.sharpe)}`,
    `Sortino ${ratio(m.sortino)}`,
    `trades ${String(m.trades)}`,
    `won ${percent(m.winRate)}`,
    `profit factor ${ratio(m.profitFactor)}`,
    `exposure ${percent(m.exposure)}`,
    `fees ${usd(m.fees)}`,
    `funding ${usd(m.funding)}`,
  ].join(' · ');
}

function segmentLines(title: string, part: SegmentReport): string[] {
  const { metrics, data } = part;
  const blocked = Object.entries(data.blocked)
    .map(([reason, count]) => `${reason} ${String(count)}`)
    .join(', ');
  const heldBack = blocked === '' ? '' : `; held back: ${blocked}`;
  return [
    `${title}: ${day(part.from)} → ${day(part.to)}, ${String(metrics.days)} days`,
    `  ${usd(metrics.startEquity)} → ${usd(metrics.endEquity)} USDC (${usd(metrics.netProfit)})`,
    `  ${figures(metrics)}`,
    ...part.phases.map((p) => `  ${p.phase.padEnd(7)} ${String(p.days).padStart(5)} days · ${figures(p)}`),
    `  data: ${String(data.bars)} candles (hyperliquid ${String(data.sources.hyperliquid)}, binance ${String(data.sources.binance)}), ` +
      `${String(data.gaps)} missing${data.warmupShort ? ', short warm-up' : ''}; funding hours ${String(data.fundingHours)}, ` +
      `without a rate ${String(data.fundingMissing)}; unfilled ${String(data.unfilled)}${heldBack}`,
  ];
}

export function backtestSummary(report: BacktestReport): string[] {
  const { strategy, params } = report;
  return [
    `${strategy.name} v${String(strategy.version)} on ${report.market} (${strategy.timeframe}), budget ${params.budget} USDC, ` +
      `risk ${params.risk}, ${params.sides}`,
    ...segmentLines('Calibration', report.calibration),
    ...segmentLines('Verification', report.verification),
  ];
}
