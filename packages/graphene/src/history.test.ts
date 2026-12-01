import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import { parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { GrapheneNode } from './accounts.ts';
import { HIVE, STEEM } from './chains.ts';
import { GrapheneHistory, operationFilter } from './history.ts';
import { operationEffect } from './operations.ts';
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

  it('rewards count when earned, by type, in every coin they pay; a claim moves nothing', () => {
    const author = operationEffect(STEEM, ME, 'author_reward', {
      author: ME,
      sbd_payout: '1.000 SBD',
      steem_payout: '0.000 STEEM',
      vesting_payout: '20.000000 VESTS',
    });
    expect(author).toMatchObject({ kind: 'reward', reward: 'author' });
    expect(author.movements).toEqual([
      { assetId: STEEM.dollar, delta: 1000n },
      { assetId: STEEM.power, delta: 20_000_000n },
    ]);
    expect(operationEffect(HIVE, ME, 'curation_reward', { curator: ME, reward: '3.500000 VESTS' })).toMatchObject({
      reward: 'curation',
      movements: [{ assetId: HIVE.power, delta: 3_500_000n }],
    });
    expect(operationEffect(HIVE, ME, 'interest', { owner: ME, interest: '0.010 HBD' }).reward).toBe('interest');
    const producer = operationEffect(STEEM, ME, 'producer_reward', { producer: ME, vesting_shares: '1.000000 VESTS' });
    expect(producer.reward).toBe('producer');
    const claim = { account: ME, reward_vests: '10.000000 VESTS' };
    expect(operationEffect(STEEM, ME, 'claim_reward_balance', claim).movements).toEqual([]);
    const others = { curator: 'bob', reward: '1.000000 VESTS' };
    expect(operationEffect(STEEM, ME, 'curation_reward', others).movements).toEqual([]);
  });

  it('power up and down move the coin into VESTS and back', () => {
    // Hive states the VESTS in a second operation; Steem leaves them to be worked out at the block.
    const hiveUp = operationEffect(HIVE, ME, 'transfer_to_vesting', { from: ME, to: ME, amount: '10.000 HIVE' });
    expect(hiveUp).toMatchObject({ kind: 'stake', movements: [{ assetId: HIVE.native, delta: -10_000n }] });
    expect(hiveUp.vestsFor).toBeUndefined();
    const completed = {
      from_account: ME,
      to_account: ME,
      vesting_shares_received: '18000.000000 VESTS',
    };
    expect(operationEffect(HIVE, ME, 'transfer_to_vesting_completed', completed).movements).toEqual([
      { assetId: HIVE.power, delta: 18_000_000_000n },
    ]);
    const steemUp = operationEffect(STEEM, ME, 'transfer_to_vesting', { from: ME, to: '', amount: '10.000 STEEM' });
    expect(steemUp).toMatchObject({ vestsFor: 10_000n, movements: [{ assetId: STEEM.native, delta: -10_000n }] });
    const down = operationEffect(STEEM, ME, 'fill_vesting_withdraw', {
      from_account: ME,
      to_account: ME,
      withdrawn: '1000.000000 VESTS',
      deposited: '0.550 STEEM',
    });
    expect(down.movements).toEqual([
      { assetId: STEEM.power, delta: -1_000_000_000n },
      { assetId: STEEM.native, delta: 550n },
    ]);
  });

  it('the internal market and conversions count when filled; account fees leave the creator', () => {
    const fill = operationEffect(STEEM, ME, 'fill_order', {
      current_owner: ME,
      current_pays: '10.000 STEEM',
      open_owner: 'bob',
      open_pays: '2.500 SBD',
    });
    expect(fill).toMatchObject({ kind: 'trade' });
    expect(fill.movements).toEqual([
      { assetId: STEEM.native, delta: -10_000n },
      { assetId: STEEM.dollar, delta: 2500n },
    ]);
    const convert = { owner: ME, amount_in: '1.000 SBD', amount_out: '4.000 STEEM' };
    expect(operationEffect(STEEM, ME, 'fill_convert_request', convert).movements).toEqual([
      { assetId: STEEM.dollar, delta: -1000n },
      { assetId: STEEM.native, delta: 4000n },
    ]);
    expect(operationEffect(HIVE, ME, 'claim_account', { creator: ME, fee: '3.000 HIVE' })).toMatchObject({
      kind: 'other',
      movements: [{ assetId: HIVE.native, delta: -3000n }],
    });
    expect(operationEffect(STEEM, ME, 'vote', { voter: ME }).movements).toEqual([]);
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

    it(`${chain.family}: every operation that moves the account's coins, rewards as daily totals`, async () => {
      const first = await history.syncStep({ wallet, chain: chain.chainId, known: none });
      expect(first.state).toBe(recorded.states[chain.family]);
      expect(first.complete).toBe(false);
      expect(first.transactions.length).toBeGreaterThan(0);
      expect(new Set(first.transactions.map((t) => t.hash)).size).toBe(first.transactions.length);
      const assets = new Set<string>([chain.native, chain.dollar, chain.power]);
      for (const t of first.transactions) {
        expect(t.counterparty).not.toBe(owner);
        expect(t.movements.every((m) => assets.has(m.assetId))).toBe(true);
        expect(t.timestamp.getTime()).toBeGreaterThan(Date.parse('2016-03-24'));
        if (t.kind === 'reward') expect(t.hash).toMatch(/^virtual-[a-z]+-\d{4}-\d{2}-\d{2}$/);
      }
      const second = await history.syncStep({ wallet, chain: chain.chainId, known: none, state: first.state });
      expect(second.transactions.length).toBeGreaterThan(0);
      // Only daily totals may appear again (they add up); other transactions are new.
      const seen = new Set(first.transactions.map((t) => t.hash));
      expect(second.transactions.some((t) => seen.has(t.hash) && t.accumulate !== true)).toBe(false);
    });
  }
});

describe('Steem power up', () => {
  it('works out the VESTS from a power down paid near the same block', async () => {
    const ops: Record<number, unknown[]> = {
      // Nothing at block 1000; at 999 two power downs: the larger one (more precise) is used.
      999: [
        { op: ['fill_vesting_withdraw', { withdrawn: '2.000000 VESTS', deposited: '0.001 STEEM' }] },
        { op: ['fill_vesting_withdraw', { withdrawn: '20000.000000 VESTS', deposited: '10.000 STEEM' }] },
      ],
    };
    const fetch: FetchFn = (_url, init) => {
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        method: string;
        params: unknown[];
      };
      const result =
        body.method === 'condenser_api.get_ops_in_block'
          ? (ops[Number(body.params[0])] ?? [])
          : [
              [
                0,
                {
                  trx_id: 'ab'.repeat(20),
                  block: 1000,
                  timestamp: '2024-01-01T00:00:00',
                  op: ['transfer_to_vesting', { from: ME, to: '', amount: '5.000 STEEM' }],
                },
              ],
            ];
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    const node = new GrapheneNode(
      new HttpClient(new ProviderGate('node', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }), { fetch }),
      'https://node.invalid',
    );
    const history = new GrapheneHistory({ id: 'steem-history', chain: STEEM, nodes: [node] });
    const step = await history.syncStep({
      wallet: walletAddress('steem', ME),
      chain: STEEM.chainId,
      known: () => Promise.resolve(new Set<string>()),
    });
    // 5 STEEM at 10 STEEM per 20000 VESTS.
    expect(step.transactions[0]?.movements).toEqual([
      { assetId: STEEM.native, delta: -5000n },
      { assetId: STEEM.power, delta: 10_000_000_000n },
    ]);
    expect(step.transactions[0]?.kind).toBe('stake');
  });
});
