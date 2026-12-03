import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeActivityProviderContract,
  describeBalanceProviderContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { isValidKaspaAddress, kaspaPayload } from './address.ts';
import { KaspaActivity, KaspaBalances } from './adapters.ts';
import { KaspaApi, type KaspaTx } from './api.ts';
import { KAS, KASPA_API, KASPA_MAINNET } from './chain.ts';
import { KaspaHistory, kaspaMovements, pageEdge } from './history.ts';
import { isValidKaspaExtendedKey, kaspaAccountKey } from './derivation.ts';
import { KaspaScan } from './scan.ts';
import { KASPA_RICH_ADDRESS, TEST_KPUB } from './test-wallets.ts';

function read(name: string): unknown {
  return parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'));
}
const api = (fetch: FetchFn, clock: Clock = new ManualClock()) =>
  new KaspaApi(
    new HttpClient(new ProviderGate('kaspa-api', DEFAULT_GATE_POLICY, { clock }), { fetch, preciseIntegers: true }),
    KASPA_API,
  );
const options = (fetch: FetchFn, clock: Clock) => ({ id: 'kaspa-api', api: api(fetch, clock), clock });
const wallet = walletAddress('kaspa', `kaspa:${KASPA_RICH_ADDRESS}`);
const chains = [KASPA_MAINNET];
const account = read('kaspa-account.json') as RecordedExchange[];
const none: HistoryRequest['known'] = () => Promise.resolve(new Set());

describe('Kaspa addresses', () => {
  it('checks the checksum and stores the payload without the prefix', () => {
    expect(isValidKaspaAddress(`kaspa:${KASPA_RICH_ADDRESS}`)).toBe(true);
    expect(isValidKaspaAddress(KASPA_RICH_ADDRESS)).toBe(true);
    expect(isValidKaspaAddress(`${KASPA_RICH_ADDRESS.slice(0, -1)}q`)).toBe(false);
    expect(kaspaPayload(`KASPA:${KASPA_RICH_ADDRESS.toUpperCase()}`)).toBe(KASPA_RICH_ADDRESS);
    expect(wallet.address).toBe(KASPA_RICH_ADDRESS);
  });
});

describeBalanceProviderContract('KaspaBalances', {
  create: (fetch, clock) => new KaspaBalances(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [{ name: 'a rich-list address (above 2^53 sompi)', wallet, chains, fixtures: account }],
});

describeActivityProviderContract('KaspaActivity', {
  create: (fetch, clock) => new KaspaActivity(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [{ name: 'a used address', wallet, chains, fixtures: account, expectedActive: chains }],
});

const ME = `kaspa:${KASPA_RICH_ADDRESS}`;
const OTHER = 'kaspa:qqwk0svxez2l0lzl3vqxpept2x4g8jnuw6dx9l9r3dm7c7f5gtyrgtfgye968';
let counter = 0;
function tx(inputs: [string, number][], outputs: [string, number][], time = 1_000_000): KaspaTx {
  counter++;
  return {
    transaction_id: counter.toString(16).padStart(64, '0'),
    block_time: time,
    is_accepted: true,
    accepting_block_blue_score: 100,
    inputs: inputs.map(([address, value]) => ({ previous_outpoint_address: address, previous_outpoint_amount: value })),
    outputs: outputs.map(([address, value]) => ({ script_public_key_address: address, amount: value })),
  };
}

describe('kaspaMovements', () => {
  it('a payment with change is one send, the fee apart', () => {
    const result = kaspaMovements(
      tx(
        [[ME, 10_000]],
        [
          [OTHER, 3_000],
          [ME, 6_900],
        ],
      ),
      new Set([ME]),
      'test',
    );
    expect(result).toMatchObject({ kind: 'send', fee: 100n, counterparty: OTHER, chainId: KASPA_MAINNET });
    expect(result.movements).toEqual([{ assetId: KAS, delta: -3000n }]);
  });

  it('coins received: no fee, the sender as counterparty', () => {
    const result = kaspaMovements(tx([[OTHER, 900]], [[ME, 500]]), new Set([ME]), 'test');
    expect(result).toMatchObject({ kind: 'receive', fee: null, counterparty: OTHER });
    expect(result.movements).toEqual([{ assetId: KAS, delta: 500n }]);
  });
});

describe('pageEdge', () => {
  const at = (time: number): KaspaTx => tx([], [], time);
  it('leaves the transactions at the edge of a full page for the next one', () => {
    const page = [at(30), at(20), at(10)];
    expect(pageEdge(page, 3, 'back')).toEqual({ keep: [page[0], page[1]], next: 11 });
    expect(pageEdge(page, 3, 'forward')).toEqual({ keep: [page[1], page[2]], next: 29 });
    expect(pageEdge(page.slice(0, 2), 3, 'back')).toEqual({ keep: page.slice(0, 2), next: null });
  });
});

describe('KaspaHistory', () => {
  const recorded = read('kaspa-history.json') as { states: { first: string }; exchanges: RecordedExchange[] };
  const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
  const history = (fetch: FetchFn, clock: Clock) =>
    new KaspaHistory({ id: 'kaspa-history', api: api(fetch, clock), clock, pageSize: 4, backfillPages: 1 });

  it('reads the newest page, then goes back a page per step (recorded)', async () => {
    const adapter = history(replayFetch(recorded.exchanges), new ManualClock(checkedAt));
    const first = await adapter.syncStep({ wallet, chain: KASPA_MAINNET, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions.length).toBeGreaterThan(0);
    for (const t of first.transactions) expect(t).toMatchObject({ chainId: KASPA_MAINNET, status: 'success' });
    const second = await adapter.syncStep({ wallet, chain: KASPA_MAINNET, known: none, state: first.state });
    expect(second.transactions.length).toBeGreaterThan(0);
    expect(second.complete).toBe(false);
  });

  it('looks for new transactions once an hour, an hour back from the newest read', async () => {
    const urls: string[] = [];
    const empty: FetchFn = (url) => {
      urls.push(url);
      return Promise.resolve(jsonResponse(200, []));
    };
    const state = recorded.states.first;
    await history(empty, new ManualClock(checkedAt + 3_600_000)).syncStep({
      wallet,
      chain: KASPA_MAINNET,
      known: none,
      state,
    });
    const { streams } = JSON.parse(state) as { streams: Record<string, { newest: number }> };
    const newest = streams[KASPA_RICH_ADDRESS]?.newest ?? 0;
    expect(new URL(urls[0] ?? '').searchParams.get('after')).toBe(String(newest - 3_600_000));
  });

  it('leaves out transactions the network did not accept', async () => {
    const rejected = { ...tx([[OTHER, 9]], [[ME, 5]]), is_accepted: false };
    const fetch: FetchFn = () => Promise.resolve(jsonResponse(200, [rejected]));
    const step = await history(fetch, new ManualClock()).syncStep({ wallet, chain: KASPA_MAINNET, known: none });
    expect(step.transactions).toEqual([]);
    expect(step.complete).toBe(true);
  });
});

describe('Kaspa extended keys', () => {
  it("derives the addresses of rusty-kaspa's own test vectors", () => {
    const account = kaspaAccountKey(TEST_KPUB);
    const receive = [0, 1, 2].map((i) => `kaspa:${account.address(0, i)}`);
    const change = [0, 1, 2].map((i) => `kaspa:${account.address(1, i)}`);
    expect(receive).toEqual([
      'kaspa:qz7ulu4c25dh7fzec9zjyrmlhnkzrg4wmf89q7gzr3gfrsj3uz6xjellj43pf',
      'kaspa:qzn3qjzf2nzyd3zj303nk4sgv0aae42v3ufutk5xsxckfels57dxjjed4qvlx',
      'kaspa:qpakxqlesqywgkq7rg4wyhjd93kmw7trkl3gpa3vd5flyt59a43yyjp28qsku',
    ]);
    expect(change).toEqual([
      'kaspa:qrqrnyzdwh9ec2q05guzy3vv33f86nvdyw52qwlmk0mewzx3dgdss3pmcd692',
      'kaspa:qqx8jlz0hh0wun5ru4glt9za3v8wj3jn7v3w55a0lyud74ppetqfqny4yhw87',
      'kaspa:qzpa69mrh2nj6xk6gq38vcnzu64necp0jwaxxyusr9xcy5udhu2m7uvql8rnd',
    ]);
    for (const a of [...receive, ...change]) expect(isValidKaspaAddress(a)).toBe(true);
  });

  it('accepts kpub keys and keeps them as they are; refuses broken ones', () => {
    expect(isValidKaspaExtendedKey(TEST_KPUB)).toBe(true);
    expect(isValidKaspaExtendedKey(`${TEST_KPUB.slice(0, -1)}w`)).toBe(false);
    expect(walletAddress('kaspa', TEST_KPUB).address).toBe(TEST_KPUB);
  });

  const recorded = read('kaspa-kpub.json') as { states: { first: string }; exchanges: RecordedExchange[] };
  const keyWallet = walletAddress('kaspa', TEST_KPUB);

  it('scans the receive and change branches up to the gap and adds up the used addresses (recorded)', async () => {
    const clock = new ManualClock();
    const shared = api(replayFetch(recorded.exchanges), clock);
    const scan = new KaspaScan(shared);
    const report = await new KaspaBalances({ id: 'kaspa-api', api: shared, scan, clock }).getBalances({
      wallet: keyWallet,
      chains,
    });
    expect(report.covered).toEqual(chains);
    const activity = await new KaspaActivity({ id: 'kaspa-api', api: shared, scan, clock }).getActivity({
      wallet: keyWallet,
      chains,
    });
    expect(activity.active).toEqual(chains);
    expect((await scan.used(TEST_KPUB, clock.now())).map((u) => u.payload)).toHaveLength(2);
  });

  it('reads the history of every used address, each transaction measured on the whole wallet (recorded)', async () => {
    const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
    const clock = new ManualClock(checkedAt);
    const history = new KaspaHistory({
      id: 'kaspa-history',
      api: api(replayFetch(recorded.exchanges), clock),
      clock,
      pageSize: 4,
      backfillPages: 2,
    });
    const first = await history.syncStep({ wallet: keyWallet, chain: KASPA_MAINNET, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions.length).toBeGreaterThan(0);
  });

  it('carries on the progress of a plain address saved before extended keys', async () => {
    const v1 = JSON.stringify({ v: 1, newest: 5, cursor: 4, done: false, checkedAt: 1 });
    const urls: string[] = [];
    const fetch: FetchFn = (url) => {
      urls.push(url);
      return Promise.resolve(jsonResponse(200, []));
    };
    const clock = new ManualClock(2);
    const step = await new KaspaHistory({ id: 'h', api: api(fetch, clock), clock }).syncStep({
      wallet,
      chain: KASPA_MAINNET,
      known: none,
      state: v1,
    });
    expect(new URL(urls[0] ?? '').searchParams.get('before')).toBe('4');
    expect(step.complete).toBe(true);
  });
});
