import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2';
import { createBase58check } from '@scure/base';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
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
import { BITCOIN_MAINNET, BLOCKSTREAM_API, BTC } from './chain.ts';
import { accountKeys } from './derivation.ts';
import { EsploraActivity, EsploraBalances, GAP_LIMIT, ScanMemo } from './esplora.ts';
import { BIP84_TEST_ZPUB, GENESIS_ADDRESS } from './test-wallets.ts';

function fixture(name: string): RecordedExchange[] {
  return parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'),
  ) as RecordedExchange[];
}

const options = (fetch: FetchFn, clock: Clock, memo?: ScanMemo) => ({
  id: 'blockstream',
  http: new HttpClient(new ProviderGate('blockstream', DEFAULT_GATE_POLICY, { clock }), { fetch }),
  baseUrl: BLOCKSTREAM_API,
  clock,
  memo,
});

const genesis = walletAddress('bip122', GENESIS_ADDRESS);
const zpub = walletAddress('bip122', BIP84_TEST_ZPUB);

describeBalanceProviderContract('EsploraBalances (Blockstream)', {
  create: (fetch, clock) => new EsploraBalances(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'a single address (genesis block)',
      wallet: genesis,
      chains: [BITCOIN_MAINNET],
      fixtures: fixture('blockstream-genesis.json'),
    },
    {
      name: 'an extended public key scanned up to the gap limit',
      wallet: zpub,
      chains: [BITCOIN_MAINNET],
      fixtures: fixture('blockstream-bip84-test-zpub.json'),
    },
  ],
});

describeActivityProviderContract('EsploraActivity (Blockstream)', {
  create: (fetch, clock) => new EsploraActivity(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'a used extended public key',
      wallet: zpub,
      chains: [BITCOIN_MAINNET],
      fixtures: fixture('blockstream-bip84-test-zpub.json'),
      expectedActive: [BITCOIN_MAINNET],
    },
  ],
});

/** Fake Esplora: the given addresses have transactions and balances, every other one is unused. */
function esplora(used: Record<string, number>): { fetch: FetchFn; calls: () => number } {
  let calls = 0;
  const fetch: FetchFn = (url) => {
    calls += 1;
    const address = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
    const sats = used[address];
    const stats =
      sats === undefined
        ? { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 }
        : { funded_txo_sum: sats + 1000, spent_txo_sum: 1000, tx_count: 2 };
    return Promise.resolve(jsonResponse(200, { address, chain_stats: stats }));
  };
  return { fetch, calls: () => calls };
}

describe('extended key scan', () => {
  const [account] = accountKeys(BIP84_TEST_ZPUB);
  if (!account) throw new Error('no account');

  it('adds up receive and change addresses and keeps going past a gap shorter than the limit', async () => {
    const fake = esplora({
      [account.address(0, 0)]: 10_000,
      [account.address(0, 15)]: 5_000,
      [account.address(1, 3)]: 1,
    });
    const report = await new EsploraBalances(options(fake.fetch, new ManualClock())).getBalances({
      wallet: zpub,
      chains: [BITCOIN_MAINNET],
    });
    expect(report.balances).toEqual([expect.objectContaining({ assetId: BTC, amount: { raw: 15_001n, decimals: 8 } })]);
    // Receive: 16 addresses up to the last used one, then 20 unused; change: 4, then 20.
    expect(fake.calls()).toBe(16 + GAP_LIMIT + 4 + GAP_LIMIT);
  });

  it('reads a SegWit account exported as xpub, an unused script type costing one branch', async () => {
    const codec = createBase58check(sha256);
    const bytes = codec.decode(BIP84_TEST_ZPUB);
    bytes.set([0x04, 0x88, 0xb2, 0x1e], 0);
    const xpub = walletAddress('bip122', codec.encode(bytes));
    const fake = esplora({ [account.address(0, 0)]: 7_000 });
    const report = await new EsploraBalances(options(fake.fetch, new ManualClock())).getBalances({
      wallet: xpub,
      chains: [BITCOIN_MAINNET],
    });
    expect(report.balances).toEqual([expect.objectContaining({ amount: { raw: 7_000n, decimals: 8 } })]);
    // SegWit: 1 used + 20 receive, 20 change; legacy, Taproot, nested SegWit: 20 receive each.
    expect(fake.calls()).toBe(1 + GAP_LIMIT + GAP_LIMIT + 3 * GAP_LIMIT);
  });

  it('reuses the same scan for activity and balances during discovery', async () => {
    const fake = esplora({ [account.address(0, 0)]: 1 });
    const clock = new ManualClock();
    const memo = new ScanMemo();
    await new EsploraActivity(options(fake.fetch, clock, memo)).getActivity({
      wallet: zpub,
      chains: [BITCOIN_MAINNET],
    });
    const afterActivity = fake.calls();
    await new EsploraBalances(options(fake.fetch, clock, memo)).getBalances({
      wallet: zpub,
      chains: [BITCOIN_MAINNET],
    });
    expect(fake.calls()).toBe(afterActivity);
    clock.advance(60_000);
    await new EsploraBalances(options(fake.fetch, clock, memo)).getBalances({
      wallet: zpub,
      chains: [BITCOIN_MAINNET],
    });
    expect(fake.calls()).toBe(2 * afterActivity);
  });

  it('reads the genesis address balance from the recording', async () => {
    const adapter = new EsploraBalances(options(replayFetch(fixture('blockstream-genesis.json')), new ManualClock()));
    const report = await adapter.getBalances({ wallet: genesis, chains: [BITCOIN_MAINNET] });
    expect(report.balances[0]?.amount.raw).toBeGreaterThan(5_000_000_000n);
  });
});
