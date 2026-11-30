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
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { GrapheneNode, toHoldings } from './accounts.ts';
import { GrapheneActivity, GrapheneBalances } from './adapters.ts';
import { HIVE, STEEM, type GrapheneChain } from './chains.ts';
import { PUBLIC_ACCOUNTS } from './test-accounts.ts';

function fixture(name: string): RecordedExchange[] {
  return parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'),
  ) as RecordedExchange[];
}

function nodes(chain: GrapheneChain, fetch: FetchFn, clock: Clock): GrapheneNode[] {
  return chain.publicNodes.map(
    (url) =>
      new GrapheneNode(
        new HttpClient(new ProviderGate(new URL(url).hostname, DEFAULT_GATE_POLICY, { clock }), {
          fetch,
          detectRateLimit: isJsonRpcRateLimit,
        }),
        url,
      ),
  );
}

function rpcMethod(init: RequestInit): string {
  return typeof init.body === 'string' ? (JSON.parse(init.body) as { method: string }).method : '';
}

const RATE_LIMIT = { jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'rate limit exceeded' } };

for (const chain of [STEEM, HIVE]) {
  const wallet = walletAddress(chain.family, PUBLIC_ACCOUNTS[chain.family]);
  const recorded = fixture(`${chain.family}-nodes.json`);
  const options = (fetch: FetchFn, clock: Clock) => ({
    id: `${chain.family}-nodes`,
    chain,
    nodes: nodes(chain, fetch, clock),
    clock,
  });

  describeBalanceProviderContract(`GrapheneBalances (${chain.name})`, {
    create: (fetch, clock) => new GrapheneBalances(options(fetch, clock)),
    unsupportedChain: evmChainId(1),
    rateLimitBody: RATE_LIMIT,
    cases: [{ name: 'a public account', wallet, chains: [chain.chainId], fixtures: recorded }],
  });

  describeActivityProviderContract(`GrapheneActivity (${chain.name})`, {
    create: (fetch, clock) => new GrapheneActivity(options(fetch, clock)),
    unsupportedChain: evmChainId(1),
    rateLimitBody: RATE_LIMIT,
    cases: [
      {
        name: 'an existing account',
        wallet,
        chains: [chain.chainId],
        fixtures: recorded,
        expectedActive: [chain.chainId],
      },
    ],
  });
}

const account = (balance: string, vests: string): Record<string, unknown> => ({
  name: 'alice',
  balance,
  savings_balance: '1.000 STEEM',
  sbd_balance: '2.500 SBD',
  savings_sbd_balance: '0.500 SBD',
  vesting_shares: vests,
});

describe('toHoldings', () => {
  it('adds liquid, savings and power (VESTS at the current ratio) exactly', () => {
    const globals = { total_vesting_fund_steem: '1000.000 STEEM', total_vesting_shares: '2000.000000 VESTS' };
    const holdings = toHoldings(STEEM, account('10.000 STEEM', '100.000000 VESTS'), globals);
    // 10 + 1 + 100 × 1000 / 2000 = 61 STEEM; 2.5 + 0.5 = 3 SBD.
    expect(holdings.native).toEqual({ raw: 61_000n, decimals: 3 });
    expect(holdings.dollar).toEqual({ raw: 3_000n, decimals: 3 });
  });

  it('rounds the power down to the chain precision, never up', () => {
    const globals = { total_vesting_fund_steem: '1.000 STEEM', total_vesting_shares: '3.000000 VESTS' };
    expect(toHoldings(STEEM, account('0.000 STEEM', '1.000000 VESTS'), globals).native.raw).toBe(1_000n + 333n);
  });

  it('refuses a field with an unexpected symbol', () => {
    const globals = { total_vesting_fund_steem: '1.000 STEEM', total_vesting_shares: '3.000000 VESTS' };
    expect(() => toHoldings(STEEM, account('1.000 HIVE', '1.000000 VESTS'), globals)).toThrow(/simbolo inatteso/);
  });
});

describe('agreement between nodes', () => {
  const wallet = walletAddress('steem', 'alice');
  const globals = { total_vesting_fund_steem: '1000.000 STEEM', total_vesting_shares: '2000.000000 VESTS' };

  function nodeAnswers(byHost: Record<string, Record<string, unknown> | 'down'>): FetchFn {
    return (url, init) => {
      const answer = byHost[new URL(url).hostname];
      if (answer === 'down' || answer === undefined) return Promise.resolve(jsonResponse(503, {}));
      const method = rpcMethod(init);
      const result = method === 'condenser_api.get_accounts' ? [answer] : globals;
      return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result }));
    };
  }

  const read = (fetch: FetchFn) => {
    const clock = new ManualClock();
    return new GrapheneBalances({
      id: 'steem-nodes',
      chain: STEEM,
      nodes: nodes(STEEM, fetch, clock),
      clock,
    }).getBalances({
      wallet,
      chains: [STEEM.chainId],
    });
  };

  it('accepts the answer when the two nodes agree', async () => {
    const same = account('10.000 STEEM', '0.000000 VESTS');
    const report = await read(nodeAnswers({ 'api.steemit.com': same, 'api.justyy.com': same }));
    expect(report.covered).toEqual([STEEM.chainId]);
    expect(report.balances.find((b) => b.assetId === STEEM.native)?.amount.raw).toBe(11_000n);
  });

  it('uses the other node when one is down', async () => {
    const report = await read(
      nodeAnswers({ 'api.steemit.com': 'down', 'api.justyy.com': account('5.000 STEEM', '0.000000 VESTS') }),
    );
    expect(report.covered).toEqual([STEEM.chainId]);
  });

  it('stores nothing when the nodes disagree, so the previous snapshot stays valid', async () => {
    const report = await read(
      nodeAnswers({
        'api.steemit.com': account('10.000 STEEM', '0.000000 VESTS'),
        'api.justyy.com': account('9.000 STEEM', '0.000000 VESTS'),
      }),
    );
    expect(report.covered).toEqual([]);
    expect(report.failed[0]?.reason).toMatch(/non concordano/);
  });

  it('reports a missing account as covered with no balances', async () => {
    const fetch: FetchFn = (_url, init) => {
      const method = rpcMethod(init);
      return Promise.resolve(
        jsonResponse(200, { jsonrpc: '2.0', id: 1, result: method === 'condenser_api.get_accounts' ? [] : globals }),
      );
    };
    const report = await read(fetch);
    expect(report).toMatchObject({ covered: [STEEM.chainId], balances: [] });
  });
});
