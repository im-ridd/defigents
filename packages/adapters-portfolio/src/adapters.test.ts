import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeBalanceProviderContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { heliusRpcUrl, SOL, SOLANA_MAINNET, SolanaStakes } from '@defigents/solana';
import { AlchemyPortfolioBalances } from './alchemy-portfolio.ts';
import { HeliusDasBalances } from './helius-das.ts';
import { ZerionBalances } from './zerion.ts';

/** Public, well-known address (never the user's): fixtures recorded by scripts/record-fixtures.ts. */
const PUBLIC_WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const CHAINS = [evmChainId(1), evmChainId(42161), evmChainId(8453)];
/** Public exchange hot wallet (the same as in packages/solana). */
const PUBLIC_SOLANA_WALLET = walletAddress('solana', '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');

function fixture(name: string): RecordedExchange[] {
  return parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'),
  ) as RecordedExchange[];
}

function http(service: string, fetch: FetchFn, clock: Clock): HttpClient {
  return new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY, { clock }), { fetch, preciseIntegers: true });
}

const alchemy = (fetch: FetchFn, clock: Clock): AlchemyPortfolioBalances =>
  new AlchemyPortfolioBalances({ apiKey: TEST_API_KEY, http: http('alchemy', fetch, clock), clock });

const zerion = (fetch: FetchFn, clock: Clock): ZerionBalances =>
  new ZerionBalances({ apiKey: TEST_API_KEY, http: http('zerion', fetch, clock), clock });

describeBalanceProviderContract('AlchemyPortfolioBalances', {
  create: alchemy,
  unsupportedChain: evmChainId(100),
  cases: [
    {
      name: 'public wallet on three chains',
      wallet: PUBLIC_WALLET,
      chains: CHAINS,
      fixtures: fixture('alchemy-portfolio.json'),
    },
  ],
});

describeBalanceProviderContract('ZerionBalances', {
  create: zerion,
  unsupportedChain: evmChainId(424_242),
  cases: [
    { name: 'public wallet on three chains', wallet: PUBLIC_WALLET, chains: CHAINS, fixtures: fixture('zerion.json') },
  ],
});

describeBalanceProviderContract('ZerionBalances (Solana)', {
  create: zerion,
  unsupportedChain: evmChainId(424_242),
  cases: [
    {
      name: 'public Solana wallet',
      wallet: PUBLIC_SOLANA_WALLET,
      chains: [SOLANA_MAINNET],
      fixtures: fixture('zerion-solana.json'),
    },
  ],
});

const helius = (fetch: FetchFn, clock: Clock): HeliusDasBalances =>
  new HeliusDasBalances({ apiKey: TEST_API_KEY, http: http('helius', fetch, clock), clock });

describeBalanceProviderContract('HeliusDasBalances', {
  create: helius,
  unsupportedChain: evmChainId(1),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests' } },
  cases: [
    {
      name: 'SOL and fungible tokens of a public wallet',
      wallet: PUBLIC_SOLANA_WALLET,
      chains: [SOLANA_MAINNET],
      fixtures: fixture('helius-das.json'),
    },
  ],
});

describe('HeliusDasBalances', () => {
  it('reads SOL exactly beyond 2^53 lamports, and token metadata', async () => {
    const report = await helius(replayFetch(fixture('helius-das.json')), new ManualClock()).getBalances({
      wallet: PUBLIC_SOLANA_WALLET,
      chains: [SOLANA_MAINNET],
    });
    const sol = report.balances.find((b) => b.assetId === SOL);
    expect(sol?.amount.raw).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    expect(report.balances.length).toBeGreaterThan(1);
    expect(report.assets.some((a) => a.logoUrl !== undefined && a.name !== undefined)).toBe(true);
  });

  it("adds the SOL of the wallet's stake accounts (ADR 0026)", async () => {
    const clock = new ManualClock();
    const replay = replayFetch(fixture('helius-das.json'));
    const fetch: FetchFn = (url, init) => {
      const body = typeof init.body === 'string' ? init.body : '{}';
      const { method } = JSON.parse(body) as { method: string };
      if (method === 'getProgramAccounts') {
        const stake = { lamports: 1_000, data: { parsed: { type: 'initialized', info: {} } } };
        return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: [{ pubkey: 'S', account: stake }] }));
      }
      if (method === 'getEpochInfo')
        return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { epoch: 1 } }));
      return replay(url, init);
    };
    const request = { wallet: PUBLIC_SOLANA_WALLET, chains: [SOLANA_MAINNET] };
    const plain = await helius(replay, clock).getBalances(request);
    const stakes = new SolanaStakes(http('helius', fetch, clock), heliusRpcUrl(TEST_API_KEY));
    const withStake = await new HeliusDasBalances({
      apiKey: TEST_API_KEY,
      http: http('helius', fetch, clock),
      clock,
      stakes,
    }).getBalances(request);
    const sol = (r: typeof plain) => r.balances.find((b) => b.assetId === SOL)?.amount.raw ?? 0n;
    expect(sol(withStake) - sol(plain)).toBe(1_000n);
  });
});

describe('ZerionBalances on Solana', () => {
  it('maps Solana positions to SOL and SPL tokens only', async () => {
    const report = await zerion(replayFetch(fixture('zerion-solana.json')), new ManualClock()).getBalances({
      wallet: PUBLIC_SOLANA_WALLET,
      chains: [SOLANA_MAINNET],
    });
    expect(report.covered).toEqual([SOLANA_MAINNET]);
    expect(report.balances.every((b) => b.assetId === SOL || b.assetId.startsWith(`${SOLANA_MAINNET}/token:`))).toBe(
      true,
    );
  });

  it('does not read EVM chains for a Solana wallet', async () => {
    const report = await zerion(replayFetch(fixture('zerion-solana.json')), new ManualClock()).getBalances({
      wallet: PUBLIC_SOLANA_WALLET,
      chains: [evmChainId(1)],
    });
    expect(report.covered).toEqual([]);
  });
});

describe('AlchemyPortfolioBalances', () => {
  it('reads native coin and tokens with metadata', async () => {
    const report = await alchemy(replayFetch(fixture('alchemy-portfolio.json')), new ManualClock()).getBalances({
      wallet: PUBLIC_WALLET,
      chains: CHAINS,
    });
    expect(report.covered).toEqual(CHAINS);
    expect(report.balances.length).toBeGreaterThan(0);
    expect(report.balances.some((b) => b.assetId === 'eip155:1/slip44:60')).toBe(true);
    for (const balance of report.balances) {
      const info = report.assets.find((a) => a.assetId === balance.assetId);
      expect(info?.decimals).toBe(balance.amount.decimals);
    }
  });

  it('hands chains to the next adapter when the wallet has too many pages of tokens', async () => {
    let page = 0;
    const endless: FetchFn = () =>
      Promise.resolve(
        new Response(JSON.stringify({ data: { tokens: [], pageKey: `page-${page++}` } }), { status: 200 }),
      );
    const report = await alchemy(endless, new ManualClock()).getBalances({ wallet: PUBLIC_WALLET, chains: CHAINS });
    expect(report.covered).toEqual([]);
    expect(report.failed.map((f) => f.chainId)).toEqual(CHAINS);
  });
});

describe('ZerionBalances', () => {
  it('maps Zerion chains through their EIP-155 id and keeps the spam flag', async () => {
    const report = await zerion(replayFetch(fixture('zerion.json')), new ManualClock()).getBalances({
      wallet: PUBLIC_WALLET,
      chains: CHAINS,
    });
    expect(report.covered).toEqual(CHAINS);
    expect(report.balances.length).toBeGreaterThan(0);
    expect(report.assets.every((a) => typeof a.spam === 'boolean')).toBe(true);
    expect(new Set(report.balances.map((b) => b.assetId)).size).toBe(report.balances.length);
  });

  it('leaves out the networks it does not know, also one listed with id 0', async () => {
    const recorded = fixture('zerion.json');
    const listed = (external_id: string) => ({ id: `listed-${external_id}`, attributes: { external_id } });
    const odd = recorded.map((e) => {
      if (!e.request.url.endsWith('/chains/')) return e;
      const { data } = e.response.body as { data: unknown[] };
      return { ...e, response: { ...e.response, body: { data: [listed('0x0'), listed(''), ...data] } } };
    });
    const read = (exchanges: RecordedExchange[]) =>
      zerion(replayFetch(exchanges), new ManualClock()).getBalances({ wallet: PUBLIC_WALLET, chains: CHAINS });
    expect(await read(odd)).toEqual(await read(recorded));
  });

  it('never sends non-EVM wallets to the API', async () => {
    const report = await zerion(() => Promise.reject(new Error('no call expected')), new ManualClock()).getBalances({
      wallet: walletAddress('steem', 'steemit'),
      chains: [evmChainId(1)],
    });
    expect(report.failed).toHaveLength(1);
  });
});
