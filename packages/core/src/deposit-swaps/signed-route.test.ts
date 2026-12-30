import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { evmChainId, parseAssetId, type AssetId } from '../ids/caip.ts';
import { DEPOSIT_SWAP_COINS, type DepositSwapCoin } from './coins.ts';
import { MarketNetworkCosts, type MarketNetworkCostsOptions } from './network-costs.ts';
import type { DepositSwapRequest } from './quote.ts';
import {
  SignedRouteQuotes,
  type CrossChainQuote,
  type CrossChainRequest,
  type CrossChainRoutes,
  type NetworkUse,
} from './signed-route.ts';

const NOW = Date.UTC(2026, 11, 29, 11);
const { btc, eth, sol, ethArbitrum, usdcArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;

/** A thousand dollars from Arbitrum to Ethereum, with 1% for us. */
const REQUEST: DepositSwapRequest = {
  sell: usdcArbitrum.asset,
  buy: usdcEthereum.asset,
  amount: 1_000_000_000n,
  recipient: 'who receives',
  refundTo: 'who sends',
  appFeeBps: 100,
};
const FOUND: CrossChainQuote = {
  expectedBuy: 1_000_000_000n,
  minBuy: 990_000_000n,
  seconds: 7,
  expiresAt: new Date(NOW + 60_000),
  gas: 250_000n,
  extraNative: 0n,
};

function setup(change: Partial<CrossChainQuote> = {}, cost = 20_000n) {
  const asked: CrossChainRequest[] = [];
  const uses: NetworkUse[] = [];
  const routes: CrossChainRoutes = {
    id: 'bridge',
    supports: (_sell, buy) => buy !== btc.asset,
    quote: (request) => {
      asked.push(request);
      return Promise.resolve({ ...FOUND, ...change });
    },
  };
  const costs = {
    costIn: (_coin: AssetId, use: NetworkUse) => {
      uses.push(use);
      return Promise.resolve(cost);
    },
  };
  return { quoter: new SignedRouteQuotes({ routes, costs }), asked, uses };
}

describe('a route between networks that we would sign', () => {
  it('takes our transactions and our fee out of what arrives', async () => {
    const { quoter, asked } = setup();
    expect(quoter.supports(REQUEST.sell, REQUEST.buy)).toBe(true);
    expect(quoter.supports(REQUEST.sell, btc.asset)).toBe(false);
    expect(await quoter.quote(REQUEST)).toEqual({
      provider: 'bridge',
      sell: REQUEST.sell,
      buy: REQUEST.buy,
      sellAmount: REQUEST.amount,
      // 1,000 less 0.02 and 1%.
      expectedBuy: 989_980_000n,
      minBuy: 979_980_000n,
      appFeeBps: 100,
      seconds: 7,
      expiresAt: FOUND.expiresAt,
    });
    expect(asked[0]).toMatchObject({ sender: 'who sends', recipient: 'who receives', slippageBps: 100 });
  });

  it('counts the gas sent to the address, the approval and our fee, more for a token', async () => {
    const { quoter, uses } = setup();
    await quoter.quote(REQUEST);
    await quoter.quote({ ...REQUEST, sell: ethArbitrum.asset });
    expect(uses.map((u) => u.gas)).toEqual([396_000n, 271_000n]);
    const solana = setup({ gas: 0n, extraNative: 3_000_000n });
    await solana.quoter.quote({ ...REQUEST, sell: sol.asset });
    await solana.quoter.quote({ ...REQUEST, sell: usdcSolana.asset });
    expect(solana.uses).toMatchObject([
      { gas: 0n, native: 3_100_000n },
      { gas: 0n, native: 3_150_000n },
    ]);
  });

  it('refuses what the costs would eat, and a fee above the most we may keep', async () => {
    const eaten = setup({}, 990_000_000n);
    await expect(eaten.quoter.quote(REQUEST)).rejects.toMatchObject({ reason: 'too-small' });
    const { quoter, asked } = setup();
    for (const appFeeBps of [-1, 1001, 0.5]) {
      await expect(quoter.quote({ ...REQUEST, appFeeBps })).rejects.toMatchObject({ reason: 'rejected' });
    }
    expect(asked).toEqual([]);
  });
});

describe('what our transactions cost', () => {
  const PRICES = new Map<AssetId, string>([
    [eth.asset, '2000'],
    [ethArbitrum.asset, '2000'],
    [sol.asset, '60'],
    [usdcEthereum.asset, '1'],
    [usdcSolana.asset, '0.9995'],
  ]);
  function market(prices = PRICES, coin?: MarketNetworkCostsOptions['coin']) {
    const calls = { gas: 0, prices: 0 };
    let now = NOW;
    let down = false;
    const costs = new MarketNetworkCosts({
      gasPrice: () => {
        calls.gas += 1;
        return down ? Promise.reject(new Error('node down')) : Promise.resolve(1_000_000_000n);
      },
      prices: {
        getPrices: ({ assets }) => {
          calls.prices += 1;
          const known = assets.filter((asset) => prices.has(asset));
          return Promise.resolve({
            prices: known.map((assetId) => ({
              assetId,
              usd: decimal(prices.get(assetId) ?? '0'),
              provenance: { source: 'test', fetchedAt: new Date(NOW) },
            })),
            assets: [],
          });
        },
      },
      now: () => now,
      coin,
    });
    return {
      costs,
      calls,
      later: (ms: number) => (now += ms),
      breaks: (broken: boolean) => (down = broken),
    };
  }
  const ON_ETHEREUM = { chain: evmChainId(1), gas: 200_000n, native: 0n };

  it('counts in any coin of the page, with a price of its own', async () => {
    const jup: DepositSwapCoin = {
      ...sol,
      asset: `${parseAssetId(sol.asset).chainId}/token:JUP` as AssetId,
      decimals: 6,
    };
    const use = { chain: parseAssetId(sol.asset).chainId, gas: 0n, native: 3_000_000n };
    const { costs } = market(new Map([...PRICES, [jup.asset, '0.5']]), (asset) => (asset === jup.asset ? jup : sol));
    // 0.18 dollars of a coin worth half a dollar.
    expect(await costs.costIn(jup.asset, use)).toBe(360_000n);
    // The coin that pays the network needs no price at all.
    const blind = market(new Map());
    expect(await blind.costs.costIn(sol.asset, use)).toBe(3_000_000n);
    expect(blind.calls.prices).toBe(0);
  });

  it('values gas with a margin of half, and rounds up', async () => {
    const { costs } = market();
    // 200,000 gas at 1 gwei is 0.0002 ETH, 0.40 dollars: with the margin 0.60.
    expect(await costs.costIn(usdcEthereum.asset, ON_ETHEREUM)).toBe(600_000n);
    expect(await costs.costIn(eth.asset, ON_ETHEREUM)).toBe(300_000_000_000_000n);
    // 0.003 SOL is 0.18 dollars, a little more in a USDC below par.
    const solana = { chain: parseAssetId(sol.asset).chainId, gas: 0n, native: 3_000_000n };
    expect(await costs.costIn(usdcSolana.asset, solana)).toBe(180_091n);
  });

  it('asks once for several routes, again after a while and after a failure', async () => {
    const { costs, calls, later, breaks } = market();
    await Promise.all([costs.costIn(eth.asset, ON_ETHEREUM), costs.costIn(usdcEthereum.asset, ON_ETHEREUM)]);
    expect(calls).toEqual({ gas: 1, prices: 1 });
    later(15_000);
    breaks(true);
    await expect(costs.costIn(usdcEthereum.asset, ON_ETHEREUM)).rejects.toThrow('node down');
    breaks(false);
    expect(await costs.costIn(usdcEthereum.asset, ON_ETHEREUM)).toBeGreaterThan(0n);
    expect(calls).toEqual({ gas: 3, prices: 2 });
  });

  it('never guesses a price it does not have', async () => {
    const { costs } = market(new Map([[eth.asset, '2000']]));
    await expect(costs.costIn(usdcEthereum.asset, ON_ETHEREUM)).rejects.toThrow('no price of USDC');
    const other = { ...ON_ETHEREUM, chain: evmChainId(10) };
    await expect(costs.costIn(eth.asset, other)).rejects.toThrow('do not price');
  });
});
