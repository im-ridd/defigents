import { decimal, evmChainId, type YieldPool } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { MIN_POOL_TVL_USD, refreshYields } from './yields.ts';

const pool: YieldPool = {
  poolId: 'p',
  chainId: evmChainId(1),
  project: 'aave-v3',
  symbol: 'USDC',
  underlying: [],
  tvlUsd: decimal('2000000'),
  apy: decimal('4'),
  apyBase: decimal('4'),
  apyReward: null,
  stablecoin: true,
  ilRisk: false,
};

describe('refreshYields', () => {
  it('replaces the pools of the provider, asking only for those above the minimum TVL', async () => {
    const asked: string[] = [];
    const saved: [string, number][] = [];
    const count = await refreshYields({
      provider: {
        id: 'defillama-yields',
        getPools: (min) => {
          asked.push(min);
          return Promise.resolve([pool]);
        },
      },
      save: (source, pools) => {
        saved.push([source, pools.length]);
        return Promise.resolve(pools.length);
      },
    });
    expect(count).toBe(1);
    expect(asked).toEqual([MIN_POOL_TVL_USD]);
    expect(saved).toEqual([['defillama-yields', 1]]);
  });

  it('keeps the previous reading when the provider returns nothing', async () => {
    const count = await refreshYields({
      provider: { id: 'x', getPools: () => Promise.resolve([]) },
      save: () => Promise.reject(new Error('must not save')),
    });
    expect(count).toBe(0);
  });
});
