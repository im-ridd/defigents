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
import { GrapheneNode, toHoldings, vestsRatio, vestsToNative } from './accounts.ts';
import { GrapheneActivity, GrapheneBalances, GraphenePositions } from './adapters.ts';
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
  it('adds liquid and savings, and keeps the power in exact VESTS', () => {
    const holdings = toHoldings(STEEM, account('10.000 STEEM', '100.000000 VESTS'));
    // 10 + 1 STEEM; 2.5 + 0.5 SBD; 100 VESTS.
    expect(holdings.native).toEqual({ raw: 11_000n, decimals: 3 });
    expect(holdings.dollar).toEqual({ raw: 3_000n, decimals: 3 });
    expect(holdings.power).toEqual({ raw: 100_000_000n, decimals: 6 });
  });

  it('converts VESTS to the native coin at a ratio, rounding down', () => {
    const globals = { total_vesting_fund_steem: '1.000 STEEM', total_vesting_shares: '3.000000 VESTS' };
    expect(vestsToNative(1_000_000n, vestsRatio(STEEM, globals))).toBe(333n);
  });

  it('refuses a field with an unexpected symbol', () => {
    expect(() => toHoldings(STEEM, account('1.000 HIVE', '1.000000 VESTS'))).toThrow(/unexpected symbol/);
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
    expect(report.failed[0]?.reason).toMatch(/disagree/);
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

describe('GraphenePositions', () => {
  it('reads the power as a position: own, delegated with the accounts, received, unclaimed, power down', async () => {
    const holder = {
      ...account('1.000 STEEM', '1000.000000 VESTS'),
      delegated_vesting_shares: '600.000000 VESTS',
      received_vesting_shares: '0.000000 VESTS',
      reward_vesting_balance: '2.500000 VESTS',
      reward_steem_balance: '0.000 STEEM',
      reward_sbd_balance: '0.100 SBD',
      vesting_withdraw_rate: '10.000000 VESTS',
      next_vesting_withdrawal: '2026-12-08T10:00:00',
    };
    const delegations = [
      { delegator: 'alice', delegatee: 'bob', vesting_shares: '100.000000 VESTS' },
      { delegator: 'alice', delegatee: 'carol', vesting_shares: '500.000000 VESTS' },
    ];
    const fetch: FetchFn = (_url, init) => {
      const method = rpcMethod(init);
      const result = method === 'condenser_api.get_accounts' ? [holder] : delegations;
      return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result }));
    };
    const clock = new ManualClock();
    const report = await new GraphenePositions({
      id: 'steem-positions',
      chain: STEEM,
      nodes: nodes(STEEM, fetch, clock),
      clock,
    }).getPositions({ wallet: walletAddress('steem', 'alice'), chains: [STEEM.chainId] });
    expect(report.covered).toEqual([STEEM.chainId]);
    const [power] = report.positions;
    expect(power).toMatchObject({ key: 'power', kind: 'staking', label: 'Steem Power' });
    expect(power?.lines.map((l) => [l.role, l.assetId, l.amount.raw])).toEqual([
      ['staked', STEEM.power, 1_000_000_000n],
      ['delegated-out', STEEM.power, 600_000_000n],
      ['unclaimed', STEEM.power, 2_500_000n],
      ['unclaimed', STEEM.dollar, 100n],
    ]);
    expect(power?.entries.map((e) => [e.name, e.amount.raw])).toEqual([
      ['carol', 500_000_000n],
      ['bob', 100_000_000n],
    ]);
    expect(power?.next).toEqual({
      at: new Date('2026-12-08T10:00:00Z'),
      assetId: STEEM.power,
      amount: { raw: 10_000_000n, decimals: 6 },
    });
  });
});
