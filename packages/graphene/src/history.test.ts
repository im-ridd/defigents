import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { GrapheneNode } from './accounts.ts';
import { HIVE, STEEM } from './chains.ts';
import { GrapheneHistory, operationEffect, vestsAsset } from './history.ts';
import { HISTORY_ACCOUNTS } from './test-accounts.ts';

const ME = 'alice';

describe('operationEffect', () => {
  it('transfers: out for the sender, in for the receiver, nothing to oneself', () => {
    expect(operationEffect(STEEM, ME, 'transfer', { from: ME, to: 'bob', amount: '1.500 STEEM' })).toEqual({
      movements: [{ assetId: STEEM.native, delta: -1500n }],
      counterparty: 'bob',
      byOwner: true,
    });
    expect(operationEffect(STEEM, ME, 'transfer', { from: 'bob', to: ME, amount: '2.000 SBD' }).movements).toEqual([
      { assetId: STEEM.dollar, delta: 2000n },
    ]);
    expect(
      operationEffect(STEEM, ME, 'transfer_to_savings', { from: ME, to: ME, amount: '5.000 STEEM' }).movements,
    ).toEqual([]);
  });

  it('power up and power down to oneself are internal; to someone else they move value', () => {
    expect(
      operationEffect(STEEM, ME, 'transfer_to_vesting', { from: ME, to: '', amount: '10.000 STEEM' }).movements,
    ).toEqual([]);
    expect(
      operationEffect(STEEM, ME, 'fill_vesting_withdraw', {
        from_account: ME,
        to_account: 'bob',
        withdrawn: '1000.000000 VESTS',
        deposited: '0.550 STEEM',
      }).movements,
    ).toEqual([{ assetId: STEEM.native, delta: -550n }]);
  });

  it('rewards: claimed balances (Steem and Hive names) and witness rewards in exact VESTS', () => {
    expect(
      operationEffect(HIVE, ME, 'claim_reward_balance', {
        account: ME,
        reward_hive: '0.001 HIVE',
        reward_hbd: '0.000 HBD',
        reward_vests: '123.456789 VESTS',
      }).movements,
    ).toEqual([
      { assetId: HIVE.native, delta: 1n },
      { assetId: HIVE.dollar, delta: 0n },
      { assetId: vestsAsset(HIVE), delta: 123_456_789n },
    ]);
    expect(
      operationEffect(STEEM, ME, 'producer_reward', { producer: ME, vesting_shares: '400.000001 VESTS' }).movements,
    ).toEqual([{ assetId: vestsAsset(STEEM), delta: 400_000_001n }]);
  });

  it('internal market: both legs; Hive history printed with the old symbols still counts', () => {
    expect(
      operationEffect(HIVE, ME, 'fill_order', {
        current_owner: ME,
        current_pays: '10.000 STEEM',
        open_owner: 'bob',
        open_pays: '2.500 SBD',
      }).movements,
    ).toEqual([
      { assetId: HIVE.native, delta: -10_000n },
      { assetId: HIVE.dollar, delta: 2500n },
    ]);
  });

  it('ignores what does not change holdings', () => {
    expect(operationEffect(STEEM, ME, 'vote', { voter: ME }).movements).toEqual([]);
    expect(
      operationEffect(STEEM, ME, 'transfer', { from: 'bob', to: 'carol', amount: '1.000 STEEM' }).movements,
    ).toEqual([]);
  });
});

describe('GrapheneHistory (recorded on public witnesses)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/graphene-history.json'), 'utf8'),
  ) as { pageSize: number; states: Record<string, string>; exchanges: RecordedExchange[] };
  const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

  for (const chain of [STEEM, HIVE]) {
    const url = chain.publicNodes[0] ?? '';
    const node = new GrapheneNode(
      new HttpClient(new ProviderGate(new URL(url).hostname, DEFAULT_GATE_POLICY), {
        fetch: replayFetch(recorded.exchanges),
        detectRateLimit: isJsonRpcRateLimit,
      }),
      url,
    );
    const history = new GrapheneHistory({
      id: `${chain.family}-history`,
      chain,
      nodes: [node],
      pageSize: recorded.pageSize,
    });
    const wallet = walletAddress(chain.family, HISTORY_ACCOUNTS[chain.family]);

    it(`${chain.family}: witness rewards arrive as exact VESTS, one transaction per operation`, async () => {
      const first = await history.syncStep({ wallet, chain: chain.chainId, known: none });
      expect(first.state).toBe(recorded.states[chain.family]);
      expect(first.transactions.length).toBeGreaterThan(0);
      const rewards = first.transactions.filter((t) => t.movements.some((m) => m.assetId === vestsAsset(chain)));
      expect(rewards.length).toBeGreaterThan(0);
      // Witness rewards come every few minutes: one running total per day.
      const daily = first.transactions.filter((t) => t.hash.startsWith('witness-rewards-'));
      // Claimed rewards are daily totals as well, never one row per claim.
      expect(first.transactions.every((t) => !t.hash.startsWith('virtual-') || t.accumulate !== true)).toBe(true);
      expect(daily.length).toBeGreaterThan(0);
      expect(daily.length).toBeLessThan(5);
      expect(daily.every((t) => t.accumulate === true && /^witness-rewards-\d{4}-\d{2}-\d{2}$/.test(t.hash))).toBe(
        true,
      );
      for (const t of first.transactions) {
        expect(t.timestamp.getTime()).toBeGreaterThan(Date.parse('2016-03-24'));
        expect(new Set(first.transactions.map((x) => x.hash)).size).toBe(first.transactions.length);
      }
      const second = await history.syncStep({ wallet, chain: chain.chainId, known: none, state: first.state });
      expect(second.transactions.length).toBeGreaterThan(0);
    });
  }
});
