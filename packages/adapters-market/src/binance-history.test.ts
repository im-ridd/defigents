import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HYPERLIQUID, PACIFICA, perpAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeFundingHistoryContract,
  describeMarketCandlesContract,
  jsonResponse,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { BINANCE_HISTORY_SAMPLE, BinanceFundingHistory, BinancePerpCandles } from './binance-history.ts';

const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/binance-history.json'), 'utf8'),
) as { recordedAt: string; exchanges: RecordedExchange[] };

const http = (fetch: FetchFn, clock?: Clock): HttpClient =>
  new HttpClient(new ProviderGate('binance-futures', DEFAULT_GATE_POLICY, clock ? { clock } : {}), { fetch });

const { candles: candleRequest, funding: fundingRequest } = BINANCE_HISTORY_SAMPLE;

describeMarketCandlesContract('BinancePerpCandles', {
  create: (fetch, clock) => new BinancePerpCandles({ http: http(fetch, clock) }),
  fixtures: fixture.exchanges,
  recordedAt: new Date(fixture.recordedAt),
  request: candleRequest,
  foreign: { ...candleRequest, market: perpAssetId(PACIFICA, 'BTC') },
});

describeFundingHistoryContract('BinanceFundingHistory', {
  create: (fetch, clock) => new BinanceFundingHistory({ http: http(fetch, clock) }),
  fixtures: fixture.exchanges,
  recordedAt: new Date(fixture.recordedAt),
  request: fundingRequest,
  foreign: { ...fundingRequest, market: perpAssetId(PACIFICA, 'BTC') },
});

describe('Binance history', () => {
  it('reads ten days of BTCUSDT 4-hour candles for the BTC perp, with the volume', async () => {
    const candles = await new BinancePerpCandles({ http: http(replayFetch(fixture.exchanges)) }).marketCandles(
      candleRequest,
    );
    expect(candles).toHaveLength(60);
    expect(candles[0]).toEqual({
      start: new Date('2021-01-01T00:00:00Z'),
      open: '28948.19',
      high: '29546.42',
      low: '28706',
      close: '29302.11',
      volume: '43210.161',
    });
  });

  it('spreads each 8-hour settlement over the hours it paid for', async () => {
    const rates = await new BinanceFundingHistory({ http: http(replayFetch(fixture.exchanges)) }).fundingHistory(
      fundingRequest,
    );
    expect(rates).toHaveLength(72);
    // Paid at 08:00 on Jan 1st for 00:00–07:59: 0.00026336 / 8 per hour.
    expect(rates.slice(0, 8).map((r) => r.rate)).toEqual(Array.from({ length: 8 }, () => '0.00003292'));
    expect(rates[8]?.rate).not.toBe(rates[0]?.rate);
  });

  it('names thousand-unit coins the Binance way, and leaves out markets Binance cannot have', async () => {
    const asked: string[] = [];
    const fetch: FetchFn = (url) => {
      asked.push(url);
      return Promise.resolve(jsonResponse(200, []));
    };
    const provider = new BinancePerpCandles({ http: http(fetch) });
    await provider.marketCandles({ ...candleRequest, market: perpAssetId(HYPERLIQUID, 'kPEPE') });
    expect(asked[0]).toContain('symbol=1000PEPEUSDT');
    expect(provider.supports(perpAssetId(HYPERLIQUID, 'xyz:TSLA'))).toBe(false);
  });
});
