import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal, evmChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeIncentiveProviderContract,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { MerklCampaigns } from './merkl-campaigns.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/merkl-campaigns.json'), 'utf8'),
) as RecordedExchange[];

const create = (fetch: FetchFn, clock: Clock = new ManualClock()): MerklCampaigns =>
  new MerklCampaigns({
    http: new HttpClient(new ProviderGate('merkl', DEFAULT_GATE_POLICY, { clock }), { fetch }),
    clock,
  });

describeIncentiveProviderContract('Merkl', {
  create,
  fixtures,
  minTvlUsd: decimal('1000000'),
  chains: [
    evmChainId(1),
    evmChainId(10),
    evmChainId(56),
    evmChainId(137),
    evmChainId(8453),
    evmChainId(42161),
    evmChainId(43114),
  ],
});

describe('MerklCampaigns', () => {
  it('keeps token rewards for supplying, pools, holding and staking; leaves out points, borrowing and RWA', async () => {
    const campaigns = await create(replayFetch(fixtures)).getCampaigns(decimal('1000000'));
    const names = campaigns.map((c) => c.name).join('\n');
    expect(campaigns.length).toBeGreaterThan(5);
    expect(campaigns.every((c) => c.action !== ('borrow' as never))).toBe(true);
    expect(names).not.toMatch(/RWA/i);
    expect(campaigns.some((c) => c.rewardSymbols.includes('PIPS'))).toBe(false);
    const aave = campaigns.find((c) => c.protocol === 'aave');
    expect(aave).toMatchObject({ action: 'lend', protocolName: 'Aave' });
    expect(aave?.url).toMatch(/^https:\/\//);
  });

  it('leaves out campaigns smaller than asked', async () => {
    const all = await create(replayFetch(fixtures)).getCampaigns(decimal('1000000'));
    const big = await create(replayFetch(fixtures)).getCampaigns(decimal('200000000'));
    expect(big.length).toBeLessThan(all.length);
  });
});
