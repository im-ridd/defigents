import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, SWAP_PROVIDERS, walletAddress } from '@defigents/core';
import { MemoryQuotaStore, MemoryReadingStore, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import type { WorkerConfig } from '../src/config.ts';
import { heliusRpcUrl, SOLANA_MAINNET, SOLANA_PUBLIC_RPC } from '@defigents/solana';
import { TRON_MAINNET } from '@defigents/tron';
import { buildServices } from '../src/services.ts';

/**
 * Phase 1 completion criterion: when a provider goes down, the backup answers and the user sees
 * no error. Uses the fixtures recorded for the adapters (public address, keys replaced).
 */
const PUBLIC_WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const CHAINS = [evmChainId(1), evmChainId(42161), evmChainId(8453)];

function fixture(pkg: string, name: string): RecordedExchange[] {
  const path = resolve(import.meta.dirname, '../../../packages', pkg, 'fixtures', name);
  return parsePreciseJson(readFileSync(path, 'utf8')) as RecordedExchange[];
}

const CONFIG: WorkerConfig = {
  databaseUrl: 'unused',
  valkeyUrl: 'unused',
  keys: {
    alchemy: 'test-key',
    drpc: undefined,
    zerion: 'test-key',
    coingecko: undefined,
    helius: undefined,
    trongrid: undefined,
    tronscan: undefined,
    tonapi: undefined,
    cronosExplorer: undefined,
    etherscan: undefined,
    nansen: undefined,
    googleAi: undefined,
    jupiter: undefined,
    nearIntents: undefined,
    relay: undefined,
  },
  nodes: { steem: undefined, hive: undefined },
  snapshotIntervalMs: 3_600_000,
  pricesIntervalMs: 900_000,
  discoveryIntervalMs: 86_400_000,
  zerionCallsPerDay: 250,
  coingeckoCallsPerMonth: 9000,
  alchemyMinIntervalMs: 0,
  alchemyCallsPerDay: 0,
  exchangeSealPrivateKey: undefined,
  telegramBotToken: undefined,
  appUrl: undefined,
  venueNetwork: 'mainnet',
  swapQuotes: false,
};

/** Alchemy (Portfolio and RPC) is down; Zerion answers from its recorded fixtures. */
function alchemyDown(): { fetch: FetchFn; alchemyCalls: () => number } {
  const zerion = replayFetch(fixture('adapters-portfolio', 'zerion.json'));
  let alchemyCalls = 0;
  const fetch: FetchFn = (url, init) => {
    if (new URL(url).hostname.endsWith('alchemy.com')) {
      alchemyCalls += 1;
      return Promise.resolve(jsonResponse(503, { error: 'service unavailable' }));
    }
    return zerion(url, init);
  };
  return { fetch, alchemyCalls: () => alchemyCalls };
}

describe('provider failover', () => {
  it('serves balances from Zerion when Alchemy is down, without reporting failures', async () => {
    const clock = new ManualClock();
    const { fetch, alchemyCalls } = alchemyDown();
    const services = buildServices(CONFIG, {
      quotaStore: new MemoryQuotaStore(clock),
      readings: new MemoryReadingStore(clock),
      knownTokens: () => Promise.resolve([]),
      clock,
      fetch,
    });
    const report = await services.balances.getBalances(PUBLIC_WALLET, CHAINS);
    expect(alchemyCalls()).toBeGreaterThan(0);
    expect(report.failed).toEqual([]);
    expect(report.covered).toHaveLength(CHAINS.length);
    expect(new Set(Object.values(report.sources))).toEqual(new Set(['zerion']));
    expect(report.balances.length).toBeGreaterThan(0);
  });

  it('stops calling a provider whose circuit is open', async () => {
    const clock = new ManualClock();
    const { fetch, alchemyCalls } = alchemyDown();
    const services = buildServices(CONFIG, {
      quotaStore: new MemoryQuotaStore(clock),
      readings: new MemoryReadingStore(clock),
      knownTokens: () => Promise.resolve([]),
      clock,
      fetch,
    });
    // Two runs with retries reach the breaker threshold (5 consecutive failures)...
    await services.balances.getBalances(PUBLIC_WALLET, CHAINS);
    await services.balances.getBalances(PUBLIC_WALLET, CHAINS);
    const beforeOpen = alchemyCalls();
    // ...then, within the cooldown, Alchemy is skipped and Zerion still answers.
    const report = await services.balances.getBalances(PUBLIC_WALLET, CHAINS);
    expect(alchemyCalls()).toBe(beforeOpen);
    expect(report.failed).toEqual([]);
  });
});

describe('Solana failover', () => {
  it('reads SOL and tokens from the public RPC when Helius is down', async () => {
    const clock = new ManualClock();
    // The public RPC answers like Helius RPC did when the fixtures were recorded.
    const recorded = replayFetch(fixture('solana', 'helius-rpc-balances.json'));
    let heliusCalls = 0;
    const fetch: FetchFn = (url, init) => {
      if (url === SOLANA_PUBLIC_RPC) return recorded(heliusRpcUrl(TEST_API_KEY), init);
      heliusCalls += 1;
      return Promise.resolve(jsonResponse(503, { error: 'unavailable' }));
    };
    const services = buildServices(
      { ...CONFIG, keys: { ...CONFIG.keys, zerion: undefined, helius: 'test-key' } },
      {
        quotaStore: new MemoryQuotaStore(clock),
        readings: new MemoryReadingStore(clock),
        knownTokens: () => Promise.resolve([]),
        clock,
        fetch,
      },
    );
    const wallet = walletAddress('solana', '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
    const report = await services.balances.getBalances(wallet, [SOLANA_MAINNET]);
    expect(heliusCalls).toBeGreaterThan(0);
    expect(report.failed).toEqual([]);
    expect(report.sources).toEqual({ [SOLANA_MAINNET]: 'solana-rpc' });
    expect(report.balances.length).toBeGreaterThan(1);
  });
});

describe('A restart of the worker', () => {
  it('does not read again the DeFi positions kept from before', async () => {
    const clock = new ManualClock();
    const readings = new MemoryReadingStore(clock);
    const recorded = replayFetch(fixture('adapters-portfolio', 'zerion-positions.json'));
    let calls = 0;
    const start = () =>
      buildServices(
        { ...CONFIG, keys: { ...CONFIG.keys, alchemy: undefined } },
        {
          quotaStore: new MemoryQuotaStore(clock),
          readings,
          knownTokens: () => Promise.resolve([]),
          clock,
          fetch: (url, init) => {
            calls += 1;
            return recorded(url, init);
          },
        },
      );
    const before = await start().positions?.getPositions(PUBLIC_WALLET, CHAINS);
    expect(before?.positions.length).toBeGreaterThan(0);
    // The list of networks and the wallet.
    expect(calls).toBe(2);
    expect(await start().positions?.getPositions(PUBLIC_WALLET, CHAINS)).toEqual(before);
    expect(calls).toBe(2);
  });
});

describe('comparison of the swap services', () => {
  it('is on only when asked for and with both keys', () => {
    const clock = new ManualClock();
    const comparisonWith = (config: WorkerConfig) =>
      buildServices(config, {
        quotaStore: new MemoryQuotaStore(clock),
        readings: new MemoryReadingStore(clock),
        knownTokens: () => Promise.resolve([]),
        clock,
        fetch: () => Promise.reject(new Error('nothing is asked at the start')),
      }).swapComparison;
    const keys = { ...CONFIG.keys, nearIntents: 'test-key', relay: 'test-key' };
    expect(comparisonWith({ ...CONFIG, keys })).toBeUndefined();
    expect(comparisonWith({ ...CONFIG, swapQuotes: true })).toBeUndefined();
    const on = comparisonWith({ ...CONFIG, keys, swapQuotes: true });
    expect(on?.quoters.map((q) => q.id)).toEqual([
      'near-intents',
      'relay',
      'chainflip',
      'thorchain',
      'exolix',
      'fixedfloat',
      'kyberswap',
      'velora',
      'jupiter',
      'across',
      'mayan',
      'direct',
    ]);
  });

  it('lets the operator turn off every provider the Swap page asks', () => {
    const clock = new ManualClock();
    const { lookups } = buildServices(
      { ...CONFIG, keys: { ...CONFIG.keys, nearIntents: 'test-key', relay: 'test-key', alchemy: 'test-key' } },
      {
        quotaStore: new MemoryQuotaStore(clock),
        readings: new MemoryReadingStore(clock),
        knownTokens: () => Promise.resolve([]),
        clock,
        fetch: () => Promise.reject(new Error('nothing is asked at the start')),
      },
    );
    expect(lookups.depositSwaps?.quoters.map((q) => q.id)).toEqual(SWAP_PROVIDERS);
  });
});

describe('Tron snapshot', () => {
  it('reads the account once, for the balances and for the staking position', async () => {
    const clock = new ManualClock();
    const recorded = replayFetch(fixture('tron', 'trongrid-staker.json'));
    let accountReads = 0;
    const fetch: FetchFn = (url, init) => {
      if (url.includes('/v1/accounts/')) accountReads += 1;
      return recorded(url, init);
    };
    const services = buildServices(CONFIG, {
      quotaStore: new MemoryQuotaStore(clock),
      readings: new MemoryReadingStore(clock),
      knownTokens: () => Promise.resolve([]),
      clock,
      fetch,
    });
    const wallet = walletAddress('tron', 'TT2T17KZhoDu47i2E4FWxfG79zdkEWkU9N');
    const balances = await services.balances.getBalances(wallet, [TRON_MAINNET]);
    const staking = await services.positions?.getPositions(wallet, [TRON_MAINNET]);
    expect(balances.covered).toEqual([TRON_MAINNET]);
    expect(staking?.positions).toHaveLength(1);
    // Twice in the same second, TronGrid would refuse every call for 30 seconds.
    expect(accountReads).toBe(1);
  });
});
