import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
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
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { heliusRpcUrl, SOL, SOLANA_MAINNET } from './chain.ts';
import { SolanaRpcActivity, SolanaRpcBalances } from './rpc-adapters.ts';
import { PUBLIC_SOLANA_WALLET } from './test-wallet.ts';

const WALLET = walletAddress('solana', PUBLIC_SOLANA_WALLET);

function fixture(name: string): RecordedExchange[] {
  return parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'),
  ) as RecordedExchange[];
}

function http(fetch: FetchFn, clock: Clock): HttpClient {
  return new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });
}

const balances = (fetch: FetchFn, clock: Clock): SolanaRpcBalances =>
  new SolanaRpcBalances({ id: 'helius-rpc', http: http(fetch, clock), url: heliusRpcUrl(TEST_API_KEY), clock });

const RATE_LIMIT = {
  jsonrpc: '2.0',
  id: 1,
  error: { code: 429, message: 'Too many requests for a specific RPC call' },
};
/** 9.3M SOL: more lamports than a JSON number can hold exactly. */
// The wallet's SOL plus its four stake accounts of 2,282,881 lamports each (ADR 0026).
const RECORDED_LAMPORTS = 9_300_003_432_457_004n + 4n * 2_282_881n;

describeBalanceProviderContract('SolanaRpcBalances (Helius RPC)', {
  create: balances,
  unsupportedChain: evmChainId(1),
  rateLimitBody: RATE_LIMIT,
  cases: [
    {
      name: 'SOL beyond 2^53 lamports and SPL tokens of both programs',
      wallet: WALLET,
      chains: [SOLANA_MAINNET],
      fixtures: fixture('helius-rpc-balances.json'),
      expected: [{ chainId: SOLANA_MAINNET, assetId: SOL, raw: RECORDED_LAMPORTS }],
    },
  ],
});

describeActivityProviderContract('SolanaRpcActivity (Helius RPC)', {
  create: (fetch, clock) =>
    new SolanaRpcActivity({ id: 'helius-rpc', http: http(fetch, clock), url: heliusRpcUrl(TEST_API_KEY), clock }),
  unsupportedChain: evmChainId(1),
  rateLimitBody: RATE_LIMIT,
  cases: [
    {
      name: 'a wallet with SOL',
      wallet: WALLET,
      chains: [SOLANA_MAINNET],
      fixtures: fixture('helius-rpc-activity.json'),
      expectedActive: [SOLANA_MAINNET],
    },
  ],
});

describe('SolanaRpcBalances', () => {
  it('returns one balance per mint, tokens included', async () => {
    const report = await balances(replayFetch(fixture('helius-rpc-balances.json')), new ManualClock()).getBalances({
      wallet: WALLET,
      chains: [SOLANA_MAINNET],
    });
    expect(new Set(report.balances.map((b) => b.assetId)).size).toBe(report.balances.length);
    expect(report.balances.filter((b) => b.assetId !== SOL).length).toBeGreaterThan(0);
  });

  it('refuses a balance that lost precision instead of storing a wrong number', async () => {
    const lossy: FetchFn = () =>
      Promise.resolve(new Response('{"jsonrpc":"2.0","id":1,"result":{"value":9300003431660337}}', { status: 200 }));
    const clock = new ManualClock();
    const adapter = new SolanaRpcBalances({
      id: 'helius-rpc',
      http: new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY, { clock }), { fetch: lossy }),
      url: heliusRpcUrl(TEST_API_KEY),
      clock,
    });
    const report = await adapter.getBalances({ wallet: WALLET, chains: [SOLANA_MAINNET] });
    expect(report.covered).toEqual([]);
    expect(report.failed[0]?.reason).toMatch(/non esatto/);
  });

  it('never asks the RPC for wallets of other families', async () => {
    const report = await balances(() => Promise.reject(new Error('no call expected')), new ManualClock()).getBalances({
      wallet: walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'),
      chains: [SOLANA_MAINNET],
    });
    expect(report.failed).toHaveLength(1);
  });
});
