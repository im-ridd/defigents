import { writeFileSync } from 'node:fs';
import { decimal, hyperliquidPriceRule, lotOfDecimals, perpAssetId, HYPERLIQUID, type Instrument } from '../../../packages/core/src/index.ts';
import {
  catalogStrategy,
  costModelSchema,
  HYPERLIQUID_BASE_COSTS,
  parseBotParams,
  runBacktest,
  timeframeMs,
  type BacktestCandle,
} from '../../../packages/strategies/src/index.ts';
import { dailyCloses, fiveMinutes, hourlyFunding, resample, type Candle } from './candles.ts';
import { DAY, figures, pct, type Daily } from './stats.ts';

/**
 * The strategies already in the Lab, run with the real engine a year at a time (each year starts with the full budget).
 * `node src/existing.ts <strategy> <coin>` writes output/existing-<strategy>-<coin>.json.
 */
const text = (v: number) => decimal(v.toFixed(8).replace(/\.?0+$/, ''));
const SIZES: Record<string, number> = { BTC: 5, ETH: 4, SOL: 2 };
const LEVERAGE: Record<string, number> = { BTC: 40, ETH: 25, SOL: 20 };

export function instrumentOf(coin: string): Instrument {
  return {
    venue: HYPERLIQUID,
    market: perpAssetId(HYPERLIQUID, coin),
    symbol: coin,
    venueRef: coin,
    kind: 'perp',
    lot: lotOfDecimals(SIZES[coin]!),
    price: hyperliquidPriceRule('perp', SIZES[coin]!),
    minNotional: decimal('10'),
    maxLeverage: LEVERAGE[coin]!,
  };
}

const engineCandle = (c: Candle): BacktestCandle => ({
  start: new Date(c.t),
  open: text(c.o),
  high: text(c.h),
  low: text(c.l),
  close: text(c.c),
  volume: text(c.v),
  source: 'binance',
});

const closesOf = (rows: readonly [number, number][]) => rows.map(([t, c]) => ({ start: new Date(t), close: text(c) }));

/** The engine on one strategy and coin: `from` to `to` is the part reported (the engine's verification part). */
export function engineRun(strategy: string, coin: string, periods: readonly [number, number][], fees = 1) {
  const compiled = catalogStrategy(strategy)!;
  const raw = fiveMinutes(coin);
  const daily = dailyCloses(coin, resample(raw, DAY));
  const btc = coin === 'BTC' ? daily : dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY));
  const history = {
    candles: resample(raw, timeframeMs(compiled.definition.timeframe)).map(engineCandle),
    funding: [...hourlyFunding(coin)].sort((a, b) => a[0] - b[0]).map(([t, r]) => ({ at: new Date(t), rate: decimal(r.toFixed(12).replace(/\.?0+$/, '') || '0') })),
    daily: { market: closesOf(daily), btc: closesOf(btc) },
  };
  const costs = costModelSchema.parse({
    ...HYPERLIQUID_BASE_COSTS,
    takerFee: String(0.00045 * fees),
    spreadBps: HYPERLIQUID_BASE_COSTS.spreadBps * fees,
    stopBps: HYPERLIQUID_BASE_COSTS.stopBps * fees,
  });
  const params = parseBotParams(compiled.definition, { market: coin, budget: '1000', risk: 'medium' });
  return periods.map(([from, to]) => {
    const report = runBacktest({
      compiled,
      params,
      instrument: instrumentOf(coin),
      history,
      // The engine wants two parts: a week before the reported one is run and thrown away.
      period: { from: from - 7 * DAY, verifyFrom: from, to },
      costs,
    });
    return report.verification;
  });
}

if (import.meta.main) {
  const [strategy, coin] = process.argv.slice(2) as [string, string];
  const first = coin === 'SOL' ? Date.UTC(2021, 0, 1) : Date.UTC(2020, 3, 1);
  const years = Array.from({ length: 7 }, (_, i) => 2020 + i).filter((y) => Date.UTC(y + 1, 0, 1) > first);
  const periods = years.map((y): [number, number] => [Math.max(first, Date.UTC(y, 0, 1)), Math.min(Date.UTC(2026, 11, 23), Date.UTC(y + 1, 0, 1))]);
  const series: Daily = [];
  const rows = engineRun(strategy, coin, periods).map((part, i) => {
    let before = 1000;
    const daily: Daily = part.curve
      .filter((p) => p.time > part.from)
      .map((p) => {
        const r = Number(p.equity) / before - 1;
        before = Number(p.equity);
        return [p.time - DAY, r];
      });
    series.push(...daily);
    return { year: years[i], ret: part.metrics.totalReturn, dd: part.metrics.maxDrawdown, trades: part.metrics.trades, fees: Number(part.metrics.fees), check: figures(daily).total };
  });
  writeFileSync(new URL(`../output/existing-${strategy}-${coin}.json`, import.meta.url), JSON.stringify({ series, rows }));
  console.log(strategy, coin, rows.map((r) => `${r.year} ${pct(r.ret)} (check ${pct(r.check)}, dd ${pct(-r.dd)}, ${r.trades})`).join(' | '));
}
