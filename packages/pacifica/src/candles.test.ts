import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HYPERLIQUID, PACIFICA, perpAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeVenueCandlesContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { PACIFICA_READ_STATUSES, PacificaApi, PacificaCandles } from './index.ts';

const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/pacifica-candles.json'), 'utf8'),
) as { recordedAt: string; from: string; to: string; exchanges: RecordedExchange[] };

function candles(fetch: FetchFn, clock: Clock = new ManualClock()): PacificaCandles {
  const http = new HttpClient(new ProviderGate('pacifica', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    answeredStatuses: PACIFICA_READ_STATUSES,
  });
  return new PacificaCandles({
    id: 'pacifica-candles',
    network: 'mainnet',
    api: new PacificaApi({ http, network: 'mainnet', clock }),
  });
}

const request = {
  market: perpAssetId(PACIFICA, 'BTC'),
  interval: '15m' as const,
  from: new Date(fixture.from),
  to: new Date(fixture.to),
};

describeVenueCandlesContract('PacificaCandles', {
  create: (fetch, clock) => candles(fetch, clock),
  fixtures: fixture.exchanges,
  recordedAt: new Date(fixture.recordedAt),
  request,
  foreign: { ...request, market: perpAssetId(HYPERLIQUID, 'BTC') },
});

describe('PacificaCandles', () => {
  it('reads a day of 15-minute candles, as exact decimals', async () => {
    const day = await candles(replayFetch(fixture.exchanges)).candles(request);
    expect(day).toHaveLength(97);
    expect([day[0]?.start, day.at(-1)?.start]).toEqual([request.from, request.to]);
    expect(day[0]?.open).toMatch(/^\d+(?:\.\d+)?$/);
  });
});
