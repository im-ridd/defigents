import { decimal, type DailyPriceRequest, type Price, type PriceHistoryProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { GrapheneNode } from './accounts.ts';
import { STEEM } from './chains.ts';
import { GraphenePowerPriceHistory, GraphenePowerPrices, vestsPrice } from './power-prices.ts';

/** A node whose ratio is 0.5 STEEM per 1000 VESTS (fund 500, shares 1,000,000). */
const node = {
  globals: () =>
    Promise.resolve({ total_vesting_fund_steem: '500.000 STEEM', total_vesting_shares: '1000000.000000 VESTS' }),
} as unknown as GrapheneNode;

describe('vestsPrice', () => {
  it('is the native price times the native coin per VESTS, exact', () => {
    expect(vestsPrice(decimal('0.2'), { fund: 500_000n, shares: 1_000_000_000_000n })).toBe('0.0001');
  });
});

describe('GraphenePowerPrices', () => {
  it('prices the power from the native coin and the chain ratio', async () => {
    const prices = new GraphenePowerPrices({
      chain: STEEM,
      nodes: [node],
      nativePrice: () => Promise.resolve(decimal('0.2')),
    });
    const report = await prices.getPrices({ assets: [STEEM.power] });
    expect(report.prices.map((p) => [p.assetId, p.usd])).toEqual([[STEEM.power, '0.0001']]);
    expect((await prices.getPrices({ assets: [STEEM.native] })).prices).toEqual([]);
  });
});

describe('GraphenePowerPriceHistory', () => {
  it('passes the native coin through and derives the power from it', async () => {
    const day = new Date('2024-01-01T00:00:00Z');
    const base: PriceHistoryProvider = {
      id: 'base',
      maxDays: 500,
      supportsChain: () => true,
      getDailyPrices: (request: DailyPriceRequest): Promise<Price[]> =>
        Promise.resolve([
          { assetId: request.asset, usd: decimal('0.3'), provenance: { source: 'base', fetchedAt: day } },
        ]),
    };
    const history = new GraphenePowerPriceHistory({ chain: STEEM, nodes: [node], base });
    const native = await history.getDailyPrices({ asset: STEEM.native, from: day, days: 1 });
    expect(native[0]?.usd).toBe('0.3');
    const power = await history.getDailyPrices({ asset: STEEM.power, from: day, days: 1 });
    expect(power[0]).toMatchObject({ assetId: STEEM.power, usd: '0.00015' });
  });
});
