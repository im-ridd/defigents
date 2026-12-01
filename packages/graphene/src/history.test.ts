import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { GrapheneNode } from './accounts.ts';
import { HIVE, STEEM } from './chains.ts';
import { GrapheneHistory, operationEffect, operationFilter } from './history.ts';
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

  it('savings and recurrent transfers between two accounts count; Hive history may print old symbols', () => {
    expect(
      operationEffect(HIVE, ME, 'fill_transfer_from_savings', { from: 'bob', to: ME, amount: '3.000 SBD' }).movements,
    ).toEqual([{ assetId: HIVE.dollar, delta: 3000n }]);
    expect(
      operationEffect(HIVE, ME, 'fill_recurrent_transfer', { from: ME, to: 'bob', amount: '1.000 HIVE' }).movements,
    ).toEqual([{ assetId: HIVE.native, delta: -1000n }]);
  });

  it('leaves rewards, power, conversions and the internal market to other views', () => {
    const skipped: [string, Record<string, unknown>][] = [
      ['claim_reward_balance', { account: ME, reward_steem: '1.000 STEEM', reward_vests: '10.000000 VESTS' }],
      ['producer_reward', { producer: ME, vesting_shares: '400.000001 VESTS' }],
      ['transfer_to_vesting', { from: ME, to: 'bob', amount: '10.000 STEEM' }],
      ['fill_vesting_withdraw', { from_account: ME, to_account: 'bob', deposited: '0.550 STEEM' }],
      ['fill_order', { current_owner: ME, current_pays: '10.000 STEEM', open_owner: 'bob', open_pays: '2.500 SBD' }],
      ['vote', { voter: ME }],
    ];
    for (const [type, data] of skipped) expect(operationEffect(STEEM, ME, type, data).movements).toEqual([]);
    expect(
      operationEffect(STEEM, ME, 'transfer', { from: 'bob', to: 'carol', amount: '1.000 STEEM' }).movements,
    ).toEqual([]);
  });
});

describe('operationFilter', () => {
  it('sets one bit per operation id, the ids from 64 in the second mask', () => {
    expect(operationFilter([2])).toEqual(['4', '0']);
    expect(operationFilter([2, 32, 59, 83])).toEqual(['576460756598390788', '524288']);
  });
});

describe('GrapheneHistory (recorded on public exchange accounts)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/graphene-history.json'), 'utf8'),
  ) as { pageSize: number; pagesPerStep: number; states: Record<string, string>; exchanges: RecordedExchange[] };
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
      pagesPerStep: recorded.pagesPerStep,
    });
    const owner = HISTORY_ACCOUNTS[chain.family];
    const wallet = walletAddress(chain.family, owner);

    it(`${chain.family}: only transfers with another account, in the chain's own coins`, async () => {
      const first = await history.syncStep({ wallet, chain: chain.chainId, known: none });
      expect(first.state).toBe(recorded.states[chain.family]);
      expect(first.complete).toBe(false);
      expect(first.transactions.length).toBeGreaterThan(0);
      expect(new Set(first.transactions.map((t) => t.hash)).size).toBe(first.transactions.length);
      for (const t of first.transactions) {
        expect(t.counterparty).not.toBeNull();
        expect(t.counterparty).not.toBe(owner);
        expect(t.movements.every((m) => m.assetId === chain.native || m.assetId === chain.dollar)).toBe(true);
        expect(t.timestamp.getTime()).toBeGreaterThan(Date.parse('2016-03-24'));
      }
      const second = await history.syncStep({ wallet, chain: chain.chainId, known: none, state: first.state });
      expect(second.transactions.length).toBeGreaterThan(0);
      const seen = new Set(first.transactions.map((t) => t.hash));
      expect(second.transactions.some((t) => seen.has(t.hash))).toBe(false);
    });
  }
});
