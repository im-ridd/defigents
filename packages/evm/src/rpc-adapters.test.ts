import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, evmChainId, walletAddress, type AssetId } from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  isJsonRpcRateLimit,
  ProviderGate,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  describeActivityProviderContract,
  describeBalanceProviderContract,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { EvmRpcActivity, EvmRpcBalances } from './rpc-adapters.ts';
import { alchemyRpcUrl } from './rpc.ts';

/** Public, well-known address (never the user's): fixtures recorded by scripts/record-fixtures.ts. */
const PUBLIC_WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const ETHEREUM = evmChainId(1);
const CHAINS = [ETHEREUM, evmChainId(42161), evmChainId(8453)];
const USDC: AssetId[] = [
  assetId(ETHEREUM, 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'),
  assetId(evmChainId(42161), 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'),
  assetId(evmChainId(8453), 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
];

function fixture(name: string): RecordedExchange[] {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8')) as RecordedExchange[];
}

function http(fetch: FetchFn, clock: Clock): HttpClient {
  return new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
  });
}

function balances(fetch: FetchFn, clock: Clock): EvmRpcBalances {
  return new EvmRpcBalances({
    id: 'alchemy-rpc',
    http: http(fetch, clock),
    url: alchemyRpcUrl(TEST_API_KEY),
    clock,
    tokenHints: (_wallet, chain) => Promise.resolve(USDC.filter((id) => id.startsWith(`${chain}/`))),
  });
}

const balanceFixtures = fixture('alchemy-rpc-balances.json');

/** Native ETH recorded for the public wallet on Ethereum, read from the raw fixture. */
function recordedNativeBalance(): bigint {
  const exchange = balanceFixtures.find(
    (e) => e.request.url.includes('eth-mainnet') && JSON.stringify(e.request.body).includes('eth_getBalance'),
  );
  return BigInt((exchange?.response.body as { result: string }).result);
}

const JSON_RPC_RATE_LIMIT = {
  jsonrpc: '2.0',
  id: 1,
  error: { code: 429, message: 'Your app has exceeded its compute units per second capacity' },
};

describeBalanceProviderContract('EvmRpcBalances (Alchemy RPC)', {
  create: balances,
  unsupportedChain: evmChainId(100),
  rateLimitBody: JSON_RPC_RATE_LIMIT,
  cases: [
    {
      name: 'native coin and hinted USDC on three chains',
      wallet: PUBLIC_WALLET,
      chains: CHAINS,
      fixtures: balanceFixtures,
      expected: [{ chainId: ETHEREUM, assetId: assetId(ETHEREUM, 'slip44', '60'), raw: recordedNativeBalance() }],
    },
  ],
});

describeActivityProviderContract('EvmRpcActivity (Alchemy RPC)', {
  create: (fetch, clock) =>
    new EvmRpcActivity({ id: 'alchemy-rpc', http: http(fetch, clock), url: alchemyRpcUrl(TEST_API_KEY), clock }),
  unsupportedChain: evmChainId(100),
  rateLimitBody: JSON_RPC_RATE_LIMIT,
  cases: [
    {
      name: 'a wallet used on three chains',
      wallet: PUBLIC_WALLET,
      chains: CHAINS,
      fixtures: fixture('alchemy-rpc-activity.json'),
      expectedActive: CHAINS,
    },
  ],
});

describe('EvmRpcBalances', () => {
  it('reports non-EVM wallets as failed instead of calling the RPC', async () => {
    const adapter = balances(() => Promise.reject(new Error('no call expected')), new ManualClock());
    const report = await adapter.getBalances({
      wallet: walletAddress('solana', 'So11111111111111111111111111111111111111112'),
      chains: [ETHEREUM],
    });
    expect(report.covered).toEqual([]);
    expect(report.failed).toEqual([{ chainId: ETHEREUM, reason: 'il wallet non è un indirizzo EVM' }]);
  });

  it('records USDC with the decimals read on chain', async () => {
    const adapter = balances(replayFetch(balanceFixtures), new ManualClock());
    const report = await adapter.getBalances({ wallet: PUBLIC_WALLET, chains: CHAINS });
    const usdcInfo = report.assets.filter((a) => USDC.includes(a.assetId));
    for (const info of usdcInfo) expect(info).toMatchObject({ decimals: 6, symbol: 'USDC' });
  });
});
