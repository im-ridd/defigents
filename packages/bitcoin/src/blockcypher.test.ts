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
import { BITCOIN_MAINNET } from './chain.ts';
import { BlockCypherActivity, BlockCypherBalances, BlockCypherHistory, dogecoinMovements } from './blockcypher.ts';
import { BLOCKCYPHER_DOGE_API, DOGE, DOGECOIN_MAINNET } from './dogecoin.ts';
import { DOGE_RICH_ADDRESS, GENESIS_ADDRESS } from './test-wallets.ts';

const options = (fetch: FetchFn, clock: Clock) => ({
  id: 'blockcypher',
  http: new HttpClient(new ProviderGate('blockcypher', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    preciseIntegers: true,
  }),
  baseUrl: BLOCKCYPHER_DOGE_API,
  clock,
});

const rich = walletAddress('bip122', DOGE_RICH_ADDRESS);
const balanceFixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/blockcypher-doge-balance.json'), 'utf8'),
) as RecordedExchange[];
const none: HistoryRequest['known'] = () => Promise.resolve(new Set());

describeBalanceProviderContract('BlockCypherBalances (Dogecoin)', {
  create: (fetch, clock) => new BlockCypherBalances(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [{ name: 'a rich-list address', wallet: rich, chains: [DOGECOIN_MAINNET], fixtures: balanceFixture }],
});

describeActivityProviderContract('BlockCypherActivity (Dogecoin)', {
  create: (fetch, clock) => new BlockCypherActivity(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'a used address',
      wallet: rich,
      chains: [DOGECOIN_MAINNET],
      fixtures: balanceFixture,
      expectedActive: [DOGECOIN_MAINNET],
    },
  ],
});

describe('BlockCypherBalances', () => {
  it('reads balances above 2^53 koinu exactly', async () => {
    const huge = 12_345_678_901_234_567_890n;
    const fetch: FetchFn = () =>
      Promise.resolve(new Response(`{"balance": ${huge.toString()}, "n_tx": 3}`, { status: 200 }));
    const report = await new BlockCypherBalances(options(fetch, new ManualClock())).getBalances({
      wallet: rich,
      chains: [DOGECOIN_MAINNET],
    });
    expect(report.balances).toEqual([expect.objectContaining({ assetId: DOGE, amount: { raw: huge, decimals: 8 } })]);
  });

  it('leaves a Bitcoin wallet to the Bitcoin adapters', async () => {
    const report = await new BlockCypherBalances(options(replayFetch([]), new ManualClock())).getBalances({
      wallet: walletAddress('bip122', GENESIS_ADDRESS),
      chains: [BITCOIN_MAINNET],
    });
    expect(report.covered).toEqual([]);
    expect(report.failed).toHaveLength(1);
  });
});

let counter = 0;
interface Ref {
  tx_hash: string;
  block_height: number;
  tx_input_n: number;
  tx_output_n: number;
  value: number;
}
function ref(hash: string, height: number, side: 'in' | 'out', value: number, n = 0): Ref {
  return {
    tx_hash: hash,
    block_height: height,
    tx_input_n: side === 'in' ? n : -1,
    tx_output_n: side === 'out' ? n : -1,
    value,
  };
}
const hash = (): string => (++counter).toString(16).padStart(64, '0');
const confirmed = '2026-11-29T11:22:09Z';

describe('dogecoinMovements', () => {
  it('coins received: the outputs paid to the address', () => {
    const h = hash();
    const result = dogecoinMovements(
      [
        { ...ref(h, 10, 'out', 500, 0), confirmed },
        { ...ref(h, 10, 'out', 500, 1), confirmed },
      ],
      'test',
    );
    expect(result).toMatchObject({ kind: 'receive', chainId: DOGECOIN_MAINNET, fee: null, blockNumber: 10n });
    expect(result.movements).toEqual([{ assetId: DOGE, delta: 1000n }]);
  });

  it('a payment with change back to the address: what left it, fee included', () => {
    const h = hash();
    const result = dogecoinMovements(
      [
        { ...ref(h, 11, 'in', 10_000, 0), confirmed },
        { ...ref(h, 11, 'out', 6_900, 1), confirmed },
      ],
      'test',
    );
    expect(result.kind).toBe('send');
    expect(result.movements).toEqual([{ assetId: DOGE, delta: -3100n }]);
  });
});

/** Fake BlockCypher: the address's references, newest first, paged by height as the real API does. */
function simulated(refs: () => Ref[]): { fetch: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchFn = (url) => {
    calls.push(url);
    const params = new URL(url).searchParams;
    const limit = Number(params.get('limit'));
    const after = params.has('after') ? Number(params.get('after')) : -Infinity;
    const before = params.has('before') ? Number(params.get('before')) : Infinity;
    const matching = refs()
      .filter((r) => r.block_height > after && r.block_height < before)
      .toSorted((a, b) => b.block_height - a.block_height);
    const page = matching.slice(0, limit);
    const bottom = page.at(-1)?.block_height;
    // A page always ends at a whole block.
    const whole = matching.filter((r, i) => i < limit || r.block_height === bottom);
    const txrefs = whole.map((r) => ({ ...r, confirmed }));
    return Promise.resolve(jsonResponse(200, { txrefs, hasMore: whole.length < matching.length }));
  };
  return { fetch, calls };
}

describe('BlockCypherHistory', () => {
  const history = (fetch: FetchFn, clock: Clock, pageSize = 3) =>
    new BlockCypherHistory({ ...options(fetch, clock), id: 'blockcypher-history', pageSize, backfillPages: 1 });

  it('reads the newest page, then older pages a step at a time down to the first transaction', async () => {
    const refs = Array.from({ length: 7 }, (_, i) => ref(hash(), 100 - i, 'out', 100));
    const api = simulated(() => refs);
    const adapter = history(api.fetch, new ManualClock());
    const first = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: none });
    expect(first.transactions).toHaveLength(6);
    expect(first.complete).toBe(false);
    const second = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: none, state: first.state });
    expect(second.transactions.map((t) => t.blockNumber)).toEqual([94n]);
    expect(second.complete).toBe(true);
  });

  it('looks for new transactions once an hour, a few blocks back, without repeating stored ones', async () => {
    const refs = [ref(hash(), 50, 'out', 100)];
    const api = simulated(() => refs);
    const clock = new ManualClock();
    const adapter = history(api.fetch, clock);
    const first = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: none });
    expect(first.complete).toBe(true);
    expect(api.calls).toHaveLength(1);

    api.calls.length = 0;
    const idle = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: none, state: first.state });
    expect(api.calls).toEqual([]);

    const fresh = hash();
    refs.push(ref(fresh, 70, 'in', 40, 0), ref(fresh, 70, 'out', 15, 1));
    clock.advance(3_600_000);
    const stored: HistoryRequest['known'] = (hashes) => Promise.resolve(new Set(hashes.filter((h) => h !== fresh)));
    const next = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: stored, state: idle.state });
    expect(new URL(api.calls[0] ?? '').searchParams.get('after')).toBe('40');
    expect(next.transactions).toMatchObject([{ hash: fresh, movements: [{ assetId: DOGE, delta: -25n }] }]);
  });

  it('refuses a Bitcoin wallet', async () => {
    const adapter = history(replayFetch([]), new ManualClock());
    await expect(
      adapter.syncStep({ wallet: walletAddress('bip122', GENESIS_ADDRESS), chain: BITCOIN_MAINNET, known: none }),
    ).rejects.toThrow(/not supported/);
  });
});

describe('BlockCypherHistory (recorded)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/blockcypher-doge-history.json'), 'utf8'),
  ) as { states: { first: string }; exchanges: RecordedExchange[] };
  const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
  const adapter = new BlockCypherHistory({
    ...options(replayFetch(recorded.exchanges), new ManualClock(checkedAt)),
    id: 'blockcypher-history',
    pageSize: 20,
    backfillPages: 1,
  });

  it('reads the newest page and one older page per step', async () => {
    const first = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions.length).toBeGreaterThan(0);
    for (const t of first.transactions) {
      expect(t).toMatchObject({ chainId: DOGECOIN_MAINNET, status: 'success', source: 'blockcypher-history' });
    }
    const second = await adapter.syncStep({ wallet: rich, chain: DOGECOIN_MAINNET, known: none, state: first.state });
    expect(second.transactions.length).toBeGreaterThan(0);
    expect(second.complete).toBe(false);
  });
});
