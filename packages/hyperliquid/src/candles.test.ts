import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HYPERLIQUID, PACIFICA, perpAssetId } from '@defigents/core';
import {
  type Clock,
  DEFAULT_GATE_POLICY,
  type FetchFn,
  HttpClient,
  ProviderGate,
  WeightBudget,
} from '@defigents/providers';
import {
  describeMarketCandlesContract,
  describeVenueCandlesContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidApi } from './api.ts';
import { HyperliquidCandles } from './candles.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE } from './weight.ts';

const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/hyperliquid-candles.json'), 'utf8'),
) as { recordedAt: string; from: string; to: string; exchanges: RecordedExchange[] };

function candles(fetch: FetchFn, clock: Clock = new ManualClock()): HyperliquidCandles {
  const gate = new ProviderGate('hyperliquid', DEFAULT_GATE_POLICY, { clock });
  const api = new HyperliquidApi({
    info: new HttpClient(gate, { fetch }),
    stats: new HttpClient(new ProviderGate('hyperliquid-stats', DEFAULT_GATE_POLICY, { clock }), { fetch }),
    budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE, clock),
  });
  return new HyperliquidCandles({ id: 'hyperliquid-candles', network: 'mainnet', api });
}

const request = {
  market: perpAssetId(HYPERLIQUID, 'BTC'),
  interval: '15m' as const,
  from: new Date(fixture.from),
  to: new Date(fixture.to),
};

describeVenueCandlesContract('HyperliquidCandles', {
  create: (fetch, clock) => candles(fetch, clock),
  fixtures: fixture.exchanges,
  recordedAt: new Date(fixture.recordedAt),
  request,
  foreign: { ...request, market: perpAssetId(PACIFICA, 'BTC') },
});

describeMarketCandlesContract('HyperliquidCandles', {
  create: (fetch, clock) => candles(fetch, clock),
  fixtures: fixture.exchanges,
  recordedAt: new Date(fixture.recordedAt),
  request,
  foreign: { ...request, market: perpAssetId(PACIFICA, 'BTC') },
});

describe('HyperliquidCandles', () => {
  it('reads a day of 15-minute candles, as exact decimals', async () => {
    const day = await candles(replayFetch(fixture.exchanges)).candles(request);
    expect(day).toHaveLength(97);
    expect(day[0]?.start.toISOString()).toBe(fixture.from);
    expect(day.at(-1)?.start.toISOString()).toBe(fixture.to);
    expect(day[0]?.open).toMatch(/^\d+(?:\.\d+)?$/);
  });

  it('gives the volume of each candle, in coins', async () => {
    const day = await candles(replayFetch(fixture.exchanges)).marketCandles(request);
    expect(day[0]).toMatchObject({ open: '45295', close: '45216', volume: '194.55159' });
  });
});
