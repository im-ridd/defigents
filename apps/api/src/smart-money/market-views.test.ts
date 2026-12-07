import { describe, expect, it } from 'vitest';
import type { MetricRow } from './market-repository.ts';
import { FigureIndex, SIGNAL_KINDS } from '@defigents/core';
import { marketSignalKinds } from '@defigents/api-contract';
import {
  coinbasePremiumView,
  coinLiquidationsOf,
  fedView,
  fundingsOf,
  liquidationsView,
  openInterestTotalOf,
  optionsView,
  trackRecordView,
} from './market-views.ts';

const row = (subject: string, value: string): MetricRow => ({
  venue: 'polymarket',
  metric: 'fed-decision',
  subject,
  value,
  ts: new Date('2026-12-06T10:00:00Z'),
  updatedAt: new Date('2026-12-06T10:05:00Z'),
});

describe('market views', () => {
  it('shows the next Fed meeting, not one already past, the most likely outcome first', () => {
    const now = new FigureIndex([
      row('2026-11-01|No change', '1'),
      row('2026-12-09|No change', '0.2'),
      row('2026-12-09|25 bps increase', '0.8'),
      row('2027-01-27|No change', '0.6'),
    ]);
    expect(fedView(now, '2026-12-06')).toEqual({
      meeting: '2026-12-09',
      outcomes: [
        { outcome: '25 bps increase', probability: '0.8' },
        { outcome: 'No change', probability: '0.2' },
      ],
    });
    // After the last meeting with odds, that one stays until new odds arrive.
    expect(fedView(now, '2027-02-01')?.meeting).toBe('2027-01-27');
    expect(fedView(new FigureIndex([]), '2026-12-06')).toBeNull();
  });

  it('keeps the list of signal rules of the contract equal to the one of core', () => {
    expect(marketSignalKinds).toEqual(SIGNAL_KINDS);
  });

  it('measures the recorded signals, leaving out rows of an unknown rule', () => {
    const row = { direction: 'down', price: '100', after1d: '95', after3d: null, after7d: null };
    expect(
      trackRecordView([
        { ...row, kind: 'crowd-long' },
        { ...row, kind: 'retired-rule' },
      ]),
    ).toEqual([
      {
        kind: 'crowd-long',
        observations: 1,
        after1d: { count: 1, hitRate: '1', averageReturn: '0.05' },
        after3d: { count: 0, hitRate: null, averageReturn: null },
        after7d: { count: 0, hitRate: null, averageReturn: null },
      },
    ]);
  });

  it('lists the funding of every venue a year, the highest first, and adds up the open interest', () => {
    const f = (venue: string, metric: string, value: string) => ({ venue, metric, subject: 'BTC', value });
    const now = new FigureIndex([
      f('hyperliquid', 'funding', '0.0000125'),
      f('okx', 'funding', '-0.000001'),
      f('lighter', 'funding', '0.00002'),
      f('binance', 'open-interest', '5000000000'),
      f('hyperliquid', 'open-interest', '2000000000'),
      f('okx', 'open-interest', '3000000000'),
    ]);
    expect(fundingsOf(now, 'BTC')).toEqual([
      { venue: 'lighter', yearly: '0.1752' },
      { venue: 'hyperliquid', yearly: '0.1095' },
      { venue: 'okx', yearly: '-0.00876' },
    ]);
    expect(openInterestTotalOf(now, 'BTC')).toEqual({
      usd: '10000000000',
      venues: [
        { venue: 'binance', usd: '5000000000' },
        { venue: 'okx', usd: '3000000000' },
        { venue: 'hyperliquid', usd: '2000000000' },
      ],
    });
    expect(openInterestTotalOf(now, 'ETH')).toBeNull();
  });

  it('shows the Coinbase premium and the options of the majors, with the day before', () => {
    const f = (venue: string, metric: string, subject: string, value: string) => ({ venue, metric, subject, value });
    const now = new FigureIndex([
      f('coinbase', 'coinbase-premium', 'BTC', '-0.0004'),
      f('deribit', 'put-call-ratio', 'BTC', '1.43'),
      f('deribit', 'skew-25d', 'BTC', '15.7'),
      f('deribit', 'skew-25d', 'ETH', '17.1'),
    ]);
    const dayAgo = new FigureIndex([
      f('deribit', 'skew-25d', 'BTC', '12'),
      f('coinbase', 'coinbase-premium', 'BTC', '0.001'),
    ]);
    const snapshots = { now, dayAgo, weekAgo: dayAgo, monthAgo: dayAgo, liquidations: new FigureIndex([]) };
    expect(coinbasePremiumView(snapshots)).toEqual([{ coin: 'BTC', value: '-0.0004', dayAgo: '0.001' }]);
    expect(optionsView(snapshots)).toEqual([
      { coin: 'BTC', putCallRatio: '1.43', skew25d: '15.7', skew25dDayAgo: '12' },
      { coin: 'ETH', putCallRatio: null, skew25d: '17.1', skew25dDayAgo: null },
    ]);
  });

  it('adds up the liquidations of a day per venue and coin, the largest first', () => {
    const f = (venue: string, metric: string, subject: string, value: string) => ({ venue, metric, subject, value });
    const sums = new FigureIndex([
      f('binance', 'liquidations-long', 'BTC', '100'),
      f('okx', 'liquidations-long', 'BTC', '50'),
      f('okx', 'liquidations-short', 'BTC', '400'),
      f('bybit', 'liquidations-long', 'ETH', '30'),
    ]);
    expect(coinLiquidationsOf(sums, 'BTC')).toEqual({
      longUsd: '150',
      shortUsd: '400',
      venues: [
        { venue: 'okx', longUsd: '50', shortUsd: '400' },
        { venue: 'binance', longUsd: '100', shortUsd: '0' },
      ],
    });
    expect(coinLiquidationsOf(sums, 'SOL')).toBeNull();
    expect(liquidationsView(sums)).toMatchObject({
      longUsd: '180',
      shortUsd: '400',
      coins: [
        { coin: 'BTC', longUsd: '150', shortUsd: '400' },
        { coin: 'ETH', longUsd: '30', shortUsd: '0' },
      ],
    });
    expect(liquidationsView(new FigureIndex([]))).toBeNull();
  });
});
