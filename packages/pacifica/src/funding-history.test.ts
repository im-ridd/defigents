import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HYPERLIQUID, PACIFICA, perpAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeFundingHistoryContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { PACIFICA_READ_STATUSES, PacificaApi, PacificaFundingHistory } from './index.ts';

const HOUR_MS = 3_600_000;
const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/pacifica-funding.json'), 'utf8'),
) as { recordedAt: string; from: string; to: string; exchanges: RecordedExchange[] };
const recordedAt = new Date(fixture.recordedAt);

function history(fetch: FetchFn, clock: Clock = new ManualClock(recordedAt.getTime())): PacificaFundingHistory {
  const http = new HttpClient(new ProviderGate('pacifica', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    answeredStatuses: PACIFICA_READ_STATUSES,
  });
  return new PacificaFundingHistory({
    id: 'pacifica-funding',
    api: new PacificaApi({ http, network: 'mainnet', clock }),
    clock,
  });
}

const request = { market: perpAssetId(PACIFICA, 'BTC'), from: new Date(fixture.from), to: new Date(fixture.to) };

describeFundingHistoryContract('PacificaFundingHistory', {
  create: (fetch, clock) => history(fetch, clock),
  fixtures: fixture.exchanges,
  recordedAt,
  request,
  foreign: { ...request, market: perpAssetId(HYPERLIQUID, 'BTC') },
});

describe('PacificaFundingHistory', () => {
  it('gives one rate an hour, at the hour it accrued over', async () => {
    const rates = await history(replayFetch(fixture.exchanges)).fundingHistory(request);
    expect(rates).toHaveLength(24);
    expect([rates[0]?.at, rates.at(-1)?.at]).toEqual([request.from, request.to]);
    const { data } = fixture.exchanges[0]?.response.body as { data: { created_at: number; funding_rate: string }[] };
    const newest = data[0]!;
    // Paid just after the hour ended.
    expect(newest.created_at - (rates.at(-1)?.at.getTime() ?? 0)).toBeGreaterThanOrEqual(HOUR_MS);
    expect(rates.at(-1)?.rate).toBe(newest.funding_rate);
  });
});
