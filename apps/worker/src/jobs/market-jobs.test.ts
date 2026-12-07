import { decimal, type Candle, type CandleProvider, type MarketMetric } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { readMarket, recordMarketSignals, REGIME_COINS, regimeMetrics, type RecordedSignal } from './market-jobs.ts';

const NOW = Date.UTC(2026, 11, 6, 10);
const DAY_MS = 86_400_000;

const figure = (venue: string, value: string): MarketMetric => ({
  venue,
  metric: 'funding',
  subject: 'BTC',
  value: decimal(value),
  at: new Date(NOW),
});

/** Daily candles closing at 100, 101, 102...: a steady rise. */
function rising(days: number): Candle[] {
  return Array.from({ length: days }, (_, i) => {
    const close = decimal(String(100 + i));
    return { start: new Date(NOW - (days - 1 - i) * DAY_MS), open: close, high: close, low: close, close };
  });
}

const candles = (series: Candle[]): CandleProvider => ({
  id: 'test-candles',
  maxCandles: 1000,
  supports: () => true,
  getCandles: (request) => Promise.resolve(new Map(request.assets.map((a) => [a.asset, series]))),
});

describe('market jobs', () => {
  it('reads the regime of BTC and ETH from their daily closes', async () => {
    const figures = await regimeMetrics(candles(rising(210)), new ManualClock(NOW));
    expect(figures.map((f) => [f.subject, f.metric, f.value])).toEqual([
      ['BTC', 'regime', '1'],
      ['BTC', 'return-30d', '0.10752688'],
      ['BTC', 'sma-200-distance', '0.47494033'],
      ['ETH', 'regime', '1'],
      ['ETH', 'return-30d', '0.10752688'],
      ['ETH', 'sma-200-distance', '0.47494033'],
    ]);
    expect(REGIME_COINS.map((c) => c.symbol)).toEqual(['BTC', 'ETH']);
    // Without 200 days of closes there is no regime.
    expect(await regimeMetrics(candles(rising(150)), new ManualClock(NOW))).toEqual([]);
  });

  it('saves what every working source read, then fails for the one that did not', async () => {
    const saved: MarketMetric[] = [];
    const run = readMarket({
      providers: [
        { id: 'one', metrics: () => Promise.resolve([figure('one', '0.1')]) },
        { id: 'down', metrics: () => Promise.reject(new Error('venue down')) },
        { id: 'two', metrics: () => Promise.resolve([figure('two', '0.2')]) },
      ],
      candles: candles(rising(210)),
      save: (metrics) => {
        saved.push(...metrics);
        return Promise.resolve(metrics.length);
      },
      clock: new ManualClock(NOW),
    });
    await expect(run).rejects.toThrow('venue down');
    expect(saved.map((f) => f.venue)).toEqual(['one', 'two', ...Array<string>(6).fill('binance')]);
  });

  it('gives every source the coins Hyperliquid describes, as the scope of the venue-wide lists', async () => {
    const scopes: unknown[] = [];
    await readMarket({
      providers: [
        {
          id: 'venue',
          metrics: (scope) => {
            scopes.push(scope);
            return Promise.resolve([]);
          },
        },
      ],
      save: () => Promise.resolve(0),
      coins: () => Promise.resolve(['BTC', 'kPEPE']),
      clock: new ManualClock(NOW),
    });
    expect(scopes).toEqual([{ coins: ['BTC', 'kPEPE'] }]);
  });

  it('writes nothing when nothing was read', async () => {
    let saves = 0;
    const written = await readMarket({
      providers: [{ id: 'empty', metrics: () => Promise.resolve([]) }],
      save: () => {
        saves++;
        return Promise.resolve(0);
      },
      clock: new ManualClock(NOW),
    });
    expect([written, saves]).toEqual([0, 0]);
  });
});

describe('market signals job', () => {
  const f = (venue: string, metric: string, subject: string, value: string) => ({ venue, metric, subject, value });

  it('records the signals active now with the price of their coin', async () => {
    const saved: RecordedSignal[] = [];
    const asked: number[] = [];
    const written = await recordMarketSignals({
      figures: (since, at) => {
        asked.push(at.getTime() - since.getTime());
        const now = at.getTime() === NOW;
        return Promise.resolve(
          now
            ? [
                f('hyperliquid', 'volume-24h', 'BTC', '100'),
                f('hyperliquid', 'price', 'BTC', '44000'),
                f('binance', 'top-trader-long-share', 'BTC', '0.77'),
                f('hyperliquid', 'volume-24h', 'STRK', '10'),
                f('hyperliquid', 'funding', 'STRK', '-0.00015'),
              ]
            : [],
        );
      },
      positioning: () => Promise.resolve([{ asset: 'venue:hyperliquid/perp:BTC', longs: 1, shorts: 3 }]),
      liquidations: () => Promise.resolve([]),
      save: (signals) => {
        saved.push(...signals);
        return Promise.resolve(signals.length);
      },
      clock: new ManualClock(NOW),
    });
    // STRK has no price: its funding signal cannot be measured, so it is not recorded.
    expect(saved.map((s) => [s.kind, s.subject, s.direction, s.price])).toEqual([
      ['smart-vs-crowd', 'BTC', 'down', '44000'],
      ['crowd-long', 'BTC', 'down', '44000'],
    ]);
    expect(written).toBe(2);
    expect(asked).toEqual([72 * 3_600_000, 3 * 3_600_000]);
  });
});
