import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { BITCOIN_MAINNET, BLOCKSTREAM_API, BTC } from './chain.ts';
import { accountKeys } from './derivation.ts';
import { GAP_LIMIT } from './esplora.ts';
import { bitcoinMovements, EsploraHistory, type EsploraTx } from './history.ts';
import { BIP84_TEST_ZPUB, GENESIS_ADDRESS } from './test-wallets.ts';

const MINE = 'bc1qmine';
const CHANGE = 'bc1qchange';
const OTHER = 'bc1qother';
const mine = new Set([MINE, CHANGE]);

let counter = 0;
function tx(inputs: [string, number][], outputs: [string, number][], fee: number, height = 900_000): EsploraTx {
  counter++;
  return {
    txid: counter.toString(16).padStart(64, '0'),
    vin: inputs.map(([address, value]) => ({ prevout: { scriptpubkey_address: address, value }, is_coinbase: false })),
    vout: outputs.map(([address, value]) => ({ scriptpubkey_address: address, value })),
    fee,
    status: { block_height: height, block_time: 1_764_000_000 },
  };
}

describe('bitcoinMovements', () => {
  it('a payment with change is one send, the fee kept apart', () => {
    const result = bitcoinMovements(
      tx(
        [[MINE, 5000]],
        [
          [OTHER, 1000],
          [CHANGE, 3900],
        ],
        100,
      ),
      mine,
      'test',
    );
    expect(result).toMatchObject({ kind: 'send', fee: 100n, counterparty: OTHER, chainId: BITCOIN_MAINNET });
    expect(result.movements).toEqual([{ assetId: BTC, delta: -1000n }]);
  });

  it('coins received from someone else: no fee, the sender is the counterparty', () => {
    const result = bitcoinMovements(tx([[OTHER, 2000]], [[MINE, 546]], 300), mine, 'test');
    expect(result).toMatchObject({ kind: 'receive', fee: null, counterparty: OTHER });
    expect(result.movements).toEqual([{ assetId: BTC, delta: 546n }]);
  });

  it('moving coins between own addresses only costs the fee', () => {
    const result = bitcoinMovements(tx([[MINE, 5000]], [[CHANGE, 4800]], 200), mine, 'test');
    expect(result).toMatchObject({ kind: 'contract', fee: 200n, movements: [] });
  });

  it('a coinjoin keeps the share of the fee inside the movement', () => {
    const result = bitcoinMovements(
      tx(
        [
          [MINE, 5000],
          [OTHER, 5000],
        ],
        [
          [CHANGE, 4900],
          [OTHER, 4900],
        ],
        200,
      ),
      mine,
      'test',
    );
    expect(result.fee).toBeNull();
    expect(result.movements).toEqual([{ assetId: BTC, delta: -100n }]);
  });
});

const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

/** An Esplora that pages like the real one: 25 confirmed transactions per page, newest first. */
function simulatedEsplora(byAddress: Map<string, EsploraTx[]>): { fetch: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchFn = (url) => {
    calls.push(url);
    const match = /\/address\/([^/]+)\/txs\/chain(?:\/([0-9a-f]+))?$/.exec(url);
    if (!match?.[1]) return Promise.resolve(jsonResponse(404, null));
    const all = byAddress.get(match[1]) ?? [];
    const start = match[2] === undefined ? 0 : all.findIndex((t) => t.txid === match[2]) + 1;
    return Promise.resolve(jsonResponse(200, all.slice(start, start + 25)));
  };
  return { fetch, calls };
}

function history(fetch: FetchFn, clock: ManualClock, backfillPages?: number): EsploraHistory {
  return new EsploraHistory({
    id: 'blockstream-history',
    http: new HttpClient(new ProviderGate('blockstream', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }, { clock }), {
      fetch,
    }),
    baseUrl: BLOCKSTREAM_API,
    clock,
    backfillPages,
  });
}

describe('EsploraHistory on an extended key', () => {
  const [account] = accountKeys(BIP84_TEST_ZPUB);
  if (!account) throw new Error('no account');
  const receive = (i: number) => account.address(0, i);
  const change = (i: number) => account.address(1, i);
  const wallet = walletAddress('bip122', BIP84_TEST_ZPUB);

  function scenario() {
    const funding = tx([[OTHER, 10_000]], [[receive(0), 8000]], 500, 100);
    const payment = tx(
      [[receive(0), 8000]],
      [
        [OTHER, 3000],
        [change(0), 4800],
      ],
      200,
      101,
    );
    const late = tx([[OTHER, 1000]], [[receive(3), 700]], 100, 102);
    const byAddress = new Map<string, EsploraTx[]>([
      [receive(0), [payment, funding]],
      [change(0), [payment]],
      [receive(3), [late]],
    ]);
    return { byAddress, funding, payment, late };
  }

  it('walks the branches up to the gap and measures each transaction on the whole wallet', async () => {
    const { byAddress, payment } = scenario();
    const esplora = simulatedEsplora(byAddress);
    const step = await history(esplora.fetch, new ManualClock()).syncStep({
      wallet,
      chain: BITCOIN_MAINNET,
      known: none,
    });
    // Receive: indices 0..3 + the gap; change: index 0 + the gap; then one empty older page per used address.
    expect(esplora.calls).toHaveLength(4 + GAP_LIMIT + 1 + GAP_LIMIT + 3);
    expect(step.complete).toBe(true);
    const deltas = step.transactions.map((t) => t.movements[0]?.delta ?? 0n);
    expect(deltas.toSorted((a, b) => Number(a - b))).toEqual([-3000n, 700n, 8000n]);
    expect(step.transactions.find((t) => t.hash === payment.txid)).toMatchObject({ kind: 'send', fee: 200n });
  });

  it('looks for new transactions once an hour, including on newly used addresses', async () => {
    const { byAddress } = scenario();
    const esplora = simulatedEsplora(byAddress);
    const clock = new ManualClock();
    const adapter = history(esplora.fetch, clock);
    const first = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none });
    esplora.calls.length = 0;
    const idle = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none, state: first.state });
    expect(esplora.calls).toEqual([]);
    expect(idle.transactions).toEqual([]);

    const fresh = tx([[OTHER, 900]], [[receive(20), 600]], 50, 103);
    byAddress.set(receive(20), [fresh]);
    clock.advance(3_600_000);
    const next = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none, state: idle.state });
    expect(next.transactions.map((t) => t.hash)).toEqual([fresh.txid]);
    expect(next.complete).toBe(true);
  });

  it('reads long histories page by page going back', async () => {
    const many = Array.from({ length: 30 }, (_, i) => tx([[OTHER, 1000]], [[receive(0), 100]], 10, 200 - i));
    const esplora = simulatedEsplora(new Map([[receive(0), many]]));
    const adapter = history(esplora.fetch, new ManualClock(), 1);
    const first = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none });
    expect(first.transactions).toHaveLength(30);
    expect(first.complete).toBe(false);
    const second = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none, state: first.state });
    expect(second.transactions).toEqual([]);
    expect(second.complete).toBe(true);
  });
});

describe('EsploraHistory (recorded on Blockstream)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/blockstream-history.json'), 'utf8'),
  ) as { states: { first: string }; exchanges: RecordedExchange[] };
  const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
  const adapter = history(replayFetch(recorded.exchanges), new ManualClock(checkedAt), 1);
  const wallet = walletAddress('bip122', GENESIS_ADDRESS);

  it('reads the newest page and one older page per step', async () => {
    const first = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none });
    // The recording kept the first state format (v1): the same data, now per script type.
    expect(JSON.parse(first.state)).toEqual({ ...JSON.parse(recorded.states.first), v: 2, lastUsed: {} });
    expect(first.transactions).toHaveLength(50);
    for (const t of first.transactions) {
      // Nobody can spend from the genesis address: everything is received.
      expect(t).toMatchObject({ kind: 'receive', fee: null, status: 'success' });
      expect(t.movements[0]?.delta).toBeGreaterThan(0n);
    }
    const second = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: none, state: first.state });
    expect(second.transactions).toHaveLength(25);
    expect(second.complete).toBe(false);
  });

  it('goes on from a state saved in the first format', async () => {
    const step = await adapter.syncStep({
      wallet,
      chain: BITCOIN_MAINNET,
      known: none,
      state: recorded.states.first,
    });
    expect(step.transactions).toHaveLength(25);
  });

  it('does not rebuild transactions already stored', async () => {
    const all: HistoryRequest['known'] = (hashes) => Promise.resolve(new Set(hashes));
    const result = await adapter.syncStep({ wallet, chain: BITCOIN_MAINNET, known: all });
    expect(result.transactions).toEqual([]);
  });
});
