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
const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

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

  it('a delegation service payout is a delegation reward; its other transfers stay transfers', () => {
    const memo = 'Daily Share from Cur8 Project. Thanks for your support!';
    expect(operationEffect(HIVE, ME, 'transfer', { from: 'cur8', to: ME, amount: '0.027 HIVE', memo })).toEqual({
      movements: [{ assetId: HIVE.native, delta: 27n }],
      counterparty: 'cur8',
      byOwner: false,
      kind: 'reward',
      reward: 'delegation',
    });
    const other = operationEffect(STEEM, ME, 'transfer', { from: 'cur8', to: ME, amount: '200.000 STEEM', memo: '' });
    expect(other).toEqual({
      movements: [{ assetId: STEEM.native, delta: 200_000n }],
      counterparty: 'cur8',
      byOwner: false,
    });
    // The memo alone is not enough, nor the sender alone.
    expect(
      operationEffect(STEEM, ME, 'transfer', { from: 'bob', to: ME, amount: '1.000 STEEM', memo }).reward,
    ).toBeUndefined();
    expect(
      operationEffect(STEEM, ME, 'transfer', { from: ME, to: 'cur8', amount: '1.000 STEEM', memo }).reward,
    ).toBeUndefined();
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
  /** A node with a power down of the wallet at block 500, a power up at 1000, the chain now at 2000. */
  function steemNode(history: unknown[], blockOps: Record<number, unknown[]> = {}): GrapheneNode {
    const answers: Record<string, (params: unknown[]) => unknown> = {
      'condenser_api.get_dynamic_global_properties': () => ({
        head_block_number: 2000,
        total_vesting_fund_steem: '500.000 STEEM',
        total_vesting_shares: '2000000.000000 VESTS',
      }),
      'condenser_api.get_ops_in_block': (params) => blockOps[Number(params[0])] ?? [],
      'condenser_api.get_account_history': () => history,
    };
    const fetch: FetchFn = (_url, init) => {
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        method: string;
        params: unknown[];
      };
      const result = answers[body.method]?.(body.params);
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    return new GrapheneNode(
      new HttpClient(new ProviderGate('node', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }), { fetch }),
      'https://node.invalid',
    );
  }
  const op = (index: number, block: number, type: string, data: Record<string, unknown>) => [
    index,
    { trx_id: (index + 1).toString(16).padStart(40, '0'), block, timestamp: '2024-01-01T00:00:00', op: [type, data] },
  ];
  const history = [
    op(0, 500, 'fill_vesting_withdraw', {
      from_account: ME,
      to_account: ME,
      withdrawn: '20000.000000 VESTS',
      deposited: '10.000 STEEM',
    }),
    op(1, 1000, 'transfer_to_vesting', { from: ME, to: '', amount: '5.000 STEEM' }),
  ];

  it('works out the VESTS between the known ratio points (a power down, and the chain now)', async () => {
    const steem = new GrapheneHistory({ id: 'steem-history', chain: STEEM, nodes: [steemNode(history)] });
    const step = await steem.syncStep({ wallet: walletAddress('steem', ME), chain: STEEM.chainId, known: none });
    const powerUp = step.transactions.find((t) => t.kind === 'stake' && t.blockNumber === 1000n);
    // 2000 VESTS per STEEM at block 500, 4000 at block 2000: 2666.67 at block 1000, for 5 STEEM.
    expect(powerUp?.movements).toEqual([
      { assetId: STEEM.native, delta: -5000n },
      { assetId: STEEM.power, delta: 13_333_333_333n },
    ]);
    expect(powerUp?.complete).toBe(true);
  });

  it('before the wallet’s first power down, takes the ratio from any power down a few blocks away', async () => {
    const node = steemNode([history[1]], {
      // A tiny power down (its rounding would skew the ratio) is skipped for a larger one further away.
      1000: [{ op: ['fill_vesting_withdraw', { withdrawn: '9.000000 VESTS', deposited: '0.004 STEEM' }] }],
      1001: [{ op: ['fill_vesting_withdraw', { withdrawn: '30000.000000 VESTS', deposited: '10.000 STEEM' }] }],
    });
    const steem = new GrapheneHistory({ id: 'steem-history', chain: STEEM, nodes: [node] });
    const step = await steem.syncStep({ wallet: walletAddress('steem', ME), chain: STEEM.chainId, known: none });
    const powerUp = step.transactions.find((t) => t.kind === 'stake');
    expect(powerUp?.movements[1]).toEqual({ assetId: STEEM.power, delta: 15_000_000_000n });
    expect(powerUp?.complete).toBe(true);
  });

  it('waits for the whole history before working out a power up', async () => {
    const steem = new GrapheneHistory({
      id: 'steem-history',
      chain: STEEM,
      nodes: [steemNode([history[1]])],
      pageSize: 1,
      pagesPerStep: 0,
    });
    const step = await steem.syncStep({ wallet: walletAddress('steem', ME), chain: STEEM.chainId, known: none });
    expect(step.complete).toBe(false);
    expect(step.transactions).toEqual([]);
    expect((JSON.parse(step.state) as { pending: unknown[] }).pending).toHaveLength(1);
  });
});
