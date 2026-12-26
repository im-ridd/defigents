import {
  assetId,
  chainId,
  SwapRefusedError,
  TransferRefusedError,
  type BuiltSwap,
  type CallDraft,
  type ChainCallProvider,
  type ChainId,
  type SwapQuote,
  type SwapRequest,
  type SwapRouteProvider,
  type TransferProvider,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { chainTransactionStatus, prepareSwap, quoteSwap, type SwapJobDeps } from './swap-jobs.ts';

const NOW = new Date(Date.UTC(2026, 11, 16, 12));
const ARBITRUM = chainId('eip155', '42161');
const USDC_TOKEN = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const USDC = assetId(ARBITRUM, 'erc20', USDC_TOKEN);
const ETH = assetId(ARBITRUM, 'slip44', '60');
const WALLET = '0x52908400098527886e0f7030069857d2e4169ee7';
const ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5';

const ask = { chain: ARBITRUM, wallet: WALLET, sell: USDC, buy: ETH, amount: '100000000', slippageBps: 50 };

interface RouteScript {
  id: string;
  /** Expected output for each slippage asked. */
  expected: bigint;
  build?: 'refuse' | 'down';
}

/** A route that quotes `expected` minus the slippage asked, and builds what it quoted. */
function route(script: RouteScript, log: string[] = []): SwapRouteProvider {
  return {
    id: script.id,
    supportsChain: (chain) => chain === ARBITRUM,
    quote(request: SwapRequest): Promise<SwapQuote> {
      log.push(`${script.id}:quote:${String(request.slippageBps)}`);
      const minBuy = script.expected - (script.expected * BigInt(request.slippageBps)) / 10_000n;
      return Promise.resolve({
        provider: script.id,
        chain: request.chain,
        sell: request.sell,
        buy: request.buy,
        sellAmount: request.amount,
        expectedBuy: script.expected,
        minBuy,
        networkFeeInBuy: null,
        router: ROUTER,
        expiresAt: new Date(NOW.getTime() + 30_000),
        raw: request.slippageBps,
      });
    },
    build(request: SwapRequest, quote: SwapQuote): Promise<BuiltSwap> {
      log.push(`${script.id}:build:${String(request.slippageBps)}`);
      if (script.build === 'refuse') return Promise.reject(new SwapRefusedError('no-route', 'cannot build'));
      if (script.build === 'down') return Promise.reject(new ProviderError(script.id, 'transient', 'down'));
      return Promise.resolve({
        provider: script.id,
        chain: request.chain,
        router: ROUTER,
        sellAmount: request.amount,
        minBuy: quote.minBuy,
        approval: { token: USDC_TOKEN, spender: ROUTER, amount: request.amount },
        call: { family: 'eip155', to: ROUTER, data: `0x${script.id === 'kyber' ? 'aa' : 'bb'}`, value: 0n },
        expiresAt: quote.expiresAt,
      });
    },
  };
}

interface Chain {
  allowance: bigint;
  /** What the chain says of the call, when it refuses it. */
  refuse?: string;
  drafts: CallDraft[];
}

function chainCalls(chain: Chain): ChainCallProvider {
  return {
    id: 'rpc',
    supportsChain: (c) => c === ARBITRUM,
    prepareCall(draft) {
      chain.drafts.push(draft);
      if (chain.refuse) return Promise.reject(new TransferRefusedError('rejected', chain.refuse));
      return Promise.resolve({ chain: draft.chain, fee: 7n, maxFee: 9n, transaction: '0x02ff' });
    },
    allowance: () => Promise.resolve(chain.allowance),
  };
}

function deps(routes: readonly SwapRouteProvider[], chain: Chain = { allowance: 0n, drafts: [] }): SwapJobDeps {
  return { routes, calls: [chainCalls(chain)], transfers: [], now: () => NOW };
}

describe('quoteSwap', () => {
  it('gives the best route and whether the token needs an approval first', async () => {
    const quoted = await quoteSwap(
      deps([route({ id: 'kyber', expected: 1000n }), route({ id: 'velora', expected: 1010n })]),
      ask,
    );
    expect(quoted).toEqual({
      status: 'quoted',
      provider: 'velora',
      router: ROUTER,
      expectedBuy: '1010',
      minBuy: '1005',
      networkFeeInBuy: null,
      approval: true,
    });
    const native = await quoteSwap(deps([route({ id: 'kyber', expected: 1000n })]), { ...ask, sell: ETH, buy: USDC });
    expect(native).toMatchObject({ status: 'quoted', approval: false });
  });

  it('says what the routes said when none has a route, and fails when all are down', async () => {
    const none: SwapRouteProvider = {
      ...route({ id: 'kyber', expected: 1n }),
      quote: () => Promise.reject(new SwapRefusedError('no-route', 'KyberSwap found no route')),
    };
    expect(await quoteSwap(deps([none]), ask)).toEqual({
      status: 'refused',
      reason: 'no-route',
      message: 'KyberSwap found no route',
    });
    const down: SwapRouteProvider = {
      ...none,
      quote: () => Promise.reject(new ProviderError('kyberswap', 'transient', 'HTTP 503')),
    };
    await expect(quoteSwap(deps([down]), ask)).rejects.toBeInstanceOf(ProviderError);
    const other = chainId('eip155', '1');
    expect(
      await quoteSwap(deps([down]), {
        ...ask,
        chain: other,
        sell: assetId(other, 'slip44', '60'),
        buy: assetId(other, 'erc20', USDC_TOKEN),
      }),
    ).toMatchObject({
      status: 'refused',
      reason: 'unsupported',
    });
  });
});

describe('prepareSwap', () => {
  const minimum = { ...ask, minimum: '990' };

  it('approves the exact amount first, zero first when an old allowance is in the way, then swaps', async () => {
    const chain: Chain = { allowance: 0n, drafts: [] };
    const routes = [route({ id: 'kyber', expected: 1000n })];
    expect(await prepareSwap(deps(routes, chain), minimum)).toEqual({
      status: 'approve',
      token: USDC_TOKEN,
      spender: ROUTER,
      amount: '100000000',
      transaction: '0x02ff',
      fee: '7',
      maxFee: '9',
    });
    expect(chain.drafts[0]?.call).toMatchObject({ family: 'eip155', to: USDC_TOKEN });
    chain.allowance = 5n;
    expect(await prepareSwap(deps(routes, chain), minimum)).toMatchObject({ status: 'approve', amount: '0' });
    chain.allowance = 100_000_000n;
    expect(await prepareSwap(deps(routes, chain), minimum)).toEqual({
      status: 'ready',
      provider: 'kyber',
      router: ROUTER,
      expectedBuy: '1000',
      minBuy: '995',
      transaction: '0x02ff',
      fee: '7',
      maxFee: '9',
    });
    expect(chain.drafts.at(-1)?.call).toMatchObject({ to: ROUTER, data: '0xaa' });
  });

  it('asks again with a tighter slippage when the price moved, and stops past the worst accepted', async () => {
    const log: string[] = [];
    const chain: Chain = { allowance: 10n ** 9n, drafts: [] };
    const moved = { ...ask, minimum: '997' };
    const ready = await prepareSwap(deps([route({ id: 'kyber', expected: 1000n }, log)], chain), moved);
    expect(ready).toMatchObject({ status: 'ready', minBuy: '997' });
    expect(log).toEqual(['kyber:quote:50', 'kyber:quote:30', 'kyber:build:30']);
    const gone = await prepareSwap(deps([route({ id: 'kyber', expected: 996n })], chain), moved);
    expect(gone).toMatchObject({ status: 'refused', reason: 'price-moved' });
  });

  it('falls back to the next route when the best cannot be built, and keeps outages outages', async () => {
    const chain: Chain = { allowance: 10n ** 9n, drafts: [] };
    const best = route({ id: 'velora', expected: 1010n, build: 'refuse' });
    const ready = await prepareSwap(deps([best, route({ id: 'kyber', expected: 1000n })], chain), minimum);
    expect(ready).toMatchObject({ status: 'ready', provider: 'kyber' });
    const down = route({ id: 'velora', expected: 1010n, build: 'down' });
    await expect(prepareSwap(deps([down], chain), minimum)).rejects.toBeInstanceOf(ProviderError);
  });

  it('passes on what the chain says of the transaction', async () => {
    const chain: Chain = { allowance: 10n ** 9n, refuse: 'it would revert', drafts: [] };
    expect(await prepareSwap(deps([route({ id: 'kyber', expected: 1000n })], chain), minimum)).toEqual({
      status: 'refused',
      reason: 'rejected',
      message: 'it would revert',
    });
    // Jupiter's own error for a route that gives less than its minimum by now.
    chain.refuse = 'This call would fail: Program JUP6 failed: custom program error: 0x1771';
    expect(await prepareSwap(deps([route({ id: 'kyber', expected: 1000n })], chain), minimum)).toMatchObject({
      status: 'refused',
      reason: 'price-moved',
    });
  });
});

describe('chainTransactionStatus', () => {
  it('asks the chain where a transaction stands, past an outage', async () => {
    const status = (answer: () => Promise<'confirmed'>): TransferProvider => ({
      id: 'rpc',
      supportsChain: (chain: ChainId) => chain === ARBITRUM,
      prepare: () => Promise.reject(new Error('unused')),
      broadcast: () => Promise.reject(new Error('unused')),
      status: answer,
    });
    const down = status(() => Promise.reject(new ProviderError('alchemy', 'transient', 'down')));
    const up = status(() => Promise.resolve('confirmed'));
    const result = await chainTransactionStatus(
      { ...deps([]), transfers: [down, up] },
      { chain: ARBITRUM, hash: '0xabc', sentAt: NOW.toISOString() },
    );
    expect(result).toEqual({ status: 'confirmed' });
  });
});
