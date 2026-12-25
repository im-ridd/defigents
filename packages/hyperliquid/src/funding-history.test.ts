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
  describeFundingHistoryContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidApi } from './api.ts';
import { HyperliquidFundingHistory } from './funding-history.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE } from './weight.ts';

const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/hyperliquid-funding.json'), 'utf8'),
) as { recordedAt: string; from: string; to: string; exchanges: RecordedExchange[] };

function history(fetch: FetchFn, clock: Clock = new ManualClock()): HyperliquidFundingHistory {
  const api = new HyperliquidApi({
    info: new HttpClient(new ProviderGate('hyperliquid', DEFAULT_GATE_POLICY, { clock }), { fetch }),
    stats: new HttpClient(new ProviderGate('hyperliquid-stats', DEFAULT_GATE_POLICY, { clock }), { fetch }),
    budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE, clock),
  });
  return new HyperliquidFundingHistory({ id: 'hyperliquid-funding', api });
}

const request = { market: perpAssetId(HYPERLIQUID, 'BTC'), from: new Date(fixture.from), to: new Date(fixture.to) };

describeFundingHistoryContract('HyperliquidFundingHistory', {
  create: (fetch, clock) => history(fetch, clock),
  fixtures: fixture.exchanges,
  recordedAt: new Date(fixture.recordedAt),
  request,
  foreign: { ...request, market: perpAssetId(PACIFICA, 'BTC') },
});

describe('HyperliquidFundingHistory', () => {
  it('keeps each rate at the hour it accrued over, the hour before it was paid', async () => {
    const rates = await history(replayFetch(fixture.exchanges)).fundingHistory(request);
    expect(rates).toHaveLength(72);
    // The first rate was paid at 14:00:00.018 for the hour from 13:00.
    expect(rates[0]).toEqual({ at: new Date(fixture.from), rate: '0.0000125' });
    expect(rates.at(-1)?.at.toISOString()).toBe(fixture.to);
  });
});
