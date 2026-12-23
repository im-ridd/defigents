import { decimal, evmChainId, type YieldPool } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { MIN_POOL_TVL_USD, MIN_PROTOCOL_TVL_USD, refreshProtocols, refreshYields } from './yields.ts';

const pool: YieldPool = {
  poolId: 'p',
  chainId: evmChainId(1),
  project: 'aave-v3',
  symbol: 'USDC',
  underlying: [],
  underlyingSymbols: [],
  underlyingPrices: [],
  tvlUsd: decimal('2000000'),
  apy: decimal('4'),
  apyBase: decimal('4'),
  apyReward: null,
  apyBorrow: null,
  stablecoin: true,
  ilRisk: false,
  poolMeta: null,
  apyMean30d: decimal('4.1'),
  apyDays: 900,
  outlier: false,
  rewardSymbols: [],
  url: 'https://defillama.com/yields/pool/x',
};

describe('refreshYields', () => {
  it('replaces the pools of the provider, asking only for those above the minimum TVL', async () => {
    const asked: string[] = [];
    const saved: [string, number][] = [];
    const count = await refreshYields({
      providers: [
        {
          id: 'defillama-yields',
          getPools: (min) => {
            asked.push(min);
            return Promise.resolve([pool]);
          },
        },
      ],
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
      providers: [{ id: 'x', getPools: () => Promise.resolve([]) }],
      save: () => Promise.reject(new Error('must not save')),
    });
    expect(count).toBe(0);
  });

  it('saves the providers that answered, then reports the one that failed', async () => {
    const saved: string[] = [];
    const run = refreshYields({
      providers: [
        { id: 'down', getPools: () => Promise.reject(new Error('node down')) },
        { id: 'graphene-staking', getPools: () => Promise.resolve([pool]) },
      ],
      save: (source, pools) => {
        saved.push(source);
        return Promise.resolve(pools.length);
      },
    });
    await expect(run).rejects.toThrow('node down');
    expect(saved).toEqual(['graphene-staking']);
  });
});

describe('refreshProtocols', () => {
  it('replaces the protocols of the provider, asking only for those above the minimum TVL', async () => {
    const asked: string[] = [];
    const saved: [string, number][] = [];
    const count = await refreshProtocols({
      providers: [
        {
          id: 'defillama-protocols',
          getProtocols: (min) => {
            asked.push(min);
            return Promise.resolve([
              {
                slug: 'aave-v3',
                name: 'Aave V3',
                category: 'Lending',
                tvlUsd: decimal('1'),
                tvlChange7d: null,
                listedAt: null,
                audits: 2,
                url: null,
                lastHack: null,
              },
            ]);
          },
        },
      ],
      save: (source, protocols) => {
        saved.push([source, protocols.length]);
        return Promise.resolve(protocols.length);
      },
    });
    expect(count).toBe(1);
    expect(asked).toEqual([MIN_PROTOCOL_TVL_USD]);
    expect(saved).toEqual([['defillama-protocols', 1]]);
  });
});
