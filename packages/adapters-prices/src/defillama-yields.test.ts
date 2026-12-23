import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal, evmChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describeYieldPoolProviderContract,
  jsonResponse,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { DEFILLAMA_LOANS_URL, DefiLlamaYields } from './defillama-yields.ts';
import { DEFILLAMA_BASE_URL } from './defillama.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/defillama-yields.json'), 'utf8'),
) as RecordedExchange[];

const client = (service: string, fetch: FetchFn) =>
  new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch });
const create = (fetch: FetchFn) =>
  new DefiLlamaYields({ http: client('defillama-yields', fetch), coinsHttp: client('defillama', fetch) });

describeYieldPoolProviderContract('DefiLlama Yields', {
  create,
  fixtures,
  minTvlUsd: decimal('1000000'),
  // Aptos is in the list but not one of our chains.
  unsupportedChain: 'aptos:1' as ReturnType<typeof evmChainId>,
});

describe('DefiLlamaYields', () => {
  it('maps chains and tokens to ours: Aave on Base pays on native USDC', async () => {
    const pools = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    const usdc = pools.find((p) => p.project === 'aave-v3' && p.chainId === evmChainId(8453) && p.symbol === 'USDC');
    expect(usdc?.underlying).toEqual(['eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913']);
    expect(usdc?.stablecoin).toBe(true);
    // Lido stakes the native coin: its zero address is the chain's ETH.
    const lido = pools.find((p) => p.project === 'lido' && p.symbol === 'STETH');
    expect(lido?.underlying).toEqual(['eip155:1/slip44:60']);
    expect(pools.every((p) => !p.chainId.startsWith('aptos'))).toBe(true);
  });

  it('tells the symbol and price of each token deposited, so wSOL and WETH are recognised (ADR 0020)', async () => {
    const pools = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    const jito = pools.find((p) => p.project === 'jito-liquid-staking' && p.symbol === 'JITOSOL');
    expect(jito?.underlying).toEqual([
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:So11111111111111111111111111111111111111112',
    ]);
    expect(jito?.underlyingSymbols).toEqual(['SOL']);
    expect(Number(jito?.underlyingPrices[0])).toBeGreaterThan(1);
    const weth = pools.find((p) => p.project === 'aave-v3' && p.chainId === evmChainId(42161) && p.symbol === 'WETH');
    expect(weth?.underlyingSymbols).toEqual(['WETH']);
    const lido = pools.find((p) => p.project === 'lido' && p.symbol === 'STETH');
    expect(lido?.underlyingSymbols).toEqual(['ETH']);
  });

  it('tells what borrowing the token of the pool costs, only when the loan is of that token', async () => {
    const pools = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    const usdc = pools.find((p) => p.project === 'aave-v3' && p.chainId === evmChainId(8453) && p.symbol === 'USDC');
    expect(Number(usdc?.apyBorrow)).toBeGreaterThan(Number(usdc?.apyBase));
    // Morpho lends USDC against cbBTC: the cost is not of cbBTC.
    const morpho = pools.find((p) => p.project === 'morpho-blue' && p.symbol === 'CBBTC');
    expect(morpho).toBeDefined();
    expect(morpho?.apyBorrow).toBeNull();
    expect(pools.find((p) => p.project === 'lido' && p.symbol === 'STETH')?.apyBorrow).toBeNull();
  });

  it('takes the rewards of borrowers off the cost, and knows markets of one pair of coins', async () => {
    const pool = (id: string, poolMeta: string | null) => ({
      pool: id,
      chain: 'Solana',
      project: 'test',
      symbol: 'SOL',
      tvlUsd: 50_000_000,
      apy: 2,
      poolMeta,
    });
    const loan = (id: string, mintedCoin: string | null = null) => ({
      pool: id,
      apyBaseBorrow: 2.5,
      apyRewardBorrow: 1.9,
      mintedCoin,
    });
    const fetch: FetchFn = (url) => {
      if (url.startsWith(DEFILLAMA_BASE_URL)) return Promise.resolve(jsonResponse(200, { coins: {} }));
      const body =
        url === DEFILLAMA_LOANS_URL
          ? [loan('many'), loan('pair'), loan('named pair'), loan('own', 'sol'), loan('other', 'USDC'), { pool: 1 }]
          : {
              data: [
                pool('many', 'SOL/BTC Market'),
                pool('pair', 'SOL/USDC'),
                pool('named pair', 'SOL/USDC (Main Market)'),
                pool('own', null),
                pool('other', null),
              ],
            };
      return Promise.resolve(jsonResponse(200, body));
    };
    const pools = await create(fetch).getPools(decimal('1000000'));
    expect(pools.map((p) => [p.poolId, p.apyBorrow])).toEqual([
      ['many', '0.6'],
      ['pair', null],
      ['named pair', null],
      ['own', '0.6'],
      ['other', null],
    ]);
  });

  it('keeps the yields when the loans do not answer', async () => {
    const replay = replayFetch(fixtures);
    const fetch: FetchFn = (url, init) =>
      url === DEFILLAMA_LOANS_URL ? Promise.resolve(jsonResponse(404, {})) : replay(url, init);
    const pools = await create(fetch).getPools(decimal('1000000'));
    expect(pools.length).toBeGreaterThan(0);
    expect(pools.every((p) => p.apyBorrow === null)).toBe(true);
  });

  it("keeps the provider's note on the pool", async () => {
    const pools = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    expect(pools.find((p) => p.project === 'sky-lending' && p.symbol === 'STUSDS')?.poolMeta).toBe('Expert Mode');
    expect(pools.find((p) => p.project === 'lido' && p.symbol === 'STETH')?.poolMeta).toBeNull();
  });

  it('keeps the 30-day average, the days of rates, the outlier flag, the reward tokens and a link (block 3e-3)', async () => {
    const pools = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    const curve = pools.find((p) => p.project === 'curve-dex' && p.symbol === 'BOLD-USDC');
    expect(Number(curve?.apyReward)).toBeGreaterThan(Number(curve?.apyBase));
    expect(curve?.rewardSymbols).toContain('CRV');
    expect(Number(curve?.apyMean30d)).toBeGreaterThan(0);
    expect(curve?.apyDays).toBeGreaterThan(30);
    expect(curve?.outlier).toBe(false);
    expect(curve?.url).toMatch(/^https:\/\/defillama\.com\/yields\/pool\/[0-9a-f-]+$/);
    const lido = pools.find((p) => p.project === 'lido' && p.symbol === 'STETH');
    expect(lido?.rewardSymbols).toEqual([]);
  });

  it('keeps only pools above the minimum TVL', async () => {
    const all = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    // Fewer pools ask for other coins: DefiLlama Coins answers none, the pools stay without symbols.
    const replay = replayFetch(fixtures);
    const noCoins: FetchFn = (url, init) =>
      url.startsWith(DEFILLAMA_BASE_URL) ? Promise.resolve(jsonResponse(200, { coins: {} })) : replay(url, init);
    const big = await create(noCoins).getPools(decimal('1000000000'));
    expect(big.length).toBeLessThan(all.length);
    expect(big.map((p) => p.symbol)).toContain('STETH');
    expect(big.every((p) => p.underlyingSymbols.every((symbol) => symbol === null))).toBe(true);
  });

  it("takes the zero address as the chain's coin, except for a pool of ETH on a chain whose coin is not ETH", async () => {
    const pool = (symbol: string, chain: string) => ({
      pool: `${symbol}-${chain}`,
      chain,
      project: 'test',
      symbol,
      tvlUsd: 50_000_000,
      apy: 2,
      underlyingTokens: ['0x0000000000000000000000000000000000000000'],
    });
    const fetch: FetchFn = (url) =>
      Promise.resolve(
        url.startsWith(DEFILLAMA_BASE_URL)
          ? jsonResponse(200, { coins: {} })
          : jsonResponse(200, { data: [pool('WBETH', 'BSC'), pool('STKBNB', 'BSC'), pool('STETH', 'Ethereum')] }),
      );
    const pools = await create(fetch).getPools(decimal('1000000'));
    expect(pools.map((p) => [p.symbol, p.underlying])).toEqual([
      ['WBETH', []],
      ['STKBNB', ['eip155:56/slip44:714']],
      ['STETH', ['eip155:1/slip44:60']],
    ]);
  });
});
