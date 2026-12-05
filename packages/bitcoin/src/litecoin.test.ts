import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeActivityProviderContract,
  describeBalanceProviderContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { sha256 } from '@noble/hashes/sha2';
import { bech32, createBase58check } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { BITCOIN_MAINNET } from './chain.ts';
import { accountKeys, isValidBitcoinAddress, isValidLitecoinAddress, isValidLitecoinWallet } from './derivation.ts';
import { isValidBip122Wallet } from './dogecoin.ts';
import { EsploraActivity, EsploraBalances } from './esplora.ts';
import { EsploraHistory } from './history.ts';
import { LITECOIN, LITECOIN_MAINNET, LITECOINSPACE_API, LTC } from './network.ts';
import { BIP84_TEST_ZPUB, GENESIS_ADDRESS, LTC_POOL_ADDRESS } from './test-wallets.ts';

const base58check = createBase58check(sha256);

/** The same account key written with another prefix (version bytes). */
function withVersion(key: string, version: number): string {
  const bytes = base58check.decode(key);
  new DataView(bytes.buffer, bytes.byteOffset).setUint32(0, version);
  return base58check.encode(bytes);
}

const LTUB = withVersion(BIP84_TEST_ZPUB, 0x019da462);

describe('Litecoin addresses and keys', () => {
  it('accepts mainnet addresses with a valid checksum only, not Bitcoin ones', () => {
    expect(isValidLitecoinAddress(LTC_POOL_ADDRESS)).toBe(true);
    expect(isValidLitecoinAddress(`${LTC_POOL_ADDRESS.slice(0, -1)}L`)).toBe(false);
    expect(isValidLitecoinAddress(GENESIS_ADDRESS)).toBe(false);
    expect(isValidBitcoinAddress(LTC_POOL_ADDRESS)).toBe(false);
    expect(isValidBip122Wallet(LTC_POOL_ADDRESS)).toBe(true);
  });

  it('derives the same keys as Bitcoin, written the Litecoin way (Ltub)', () => {
    expect(LTUB.startsWith('Ltub')).toBe(true);
    expect(isValidLitecoinWallet(LTUB)).toBe(true);
    expect(isValidBip122Wallet(LTUB)).toBe(true);
    const [bitcoin] = accountKeys(BIP84_TEST_ZPUB);
    const litecoin = accountKeys(LTUB, LITECOIN);
    // An Ltub may stand for a SegWit or a legacy account: both are scanned.
    expect(litecoin.map((a) => a.script)).toEqual(['p2wpkh', 'p2pkh', 'p2sh-p2wpkh']);
    const segwit = litecoin[0]?.address(0, 0) ?? '';
    const btc = bitcoin?.address(0, 0) ?? '';
    expect(segwit.startsWith('ltc1q')).toBe(true);
    expect(isValidLitecoinAddress(segwit)).toBe(true);
    // Same witness program as the Bitcoin address of the BIP84 test vector, another prefix.
    expect(bech32.decode(segwit as `${string}1${string}`).words).toEqual(
      bech32.decode(btc as `${string}1${string}`).words,
    );
    const legacy = litecoin[1]?.address(0, 0) ?? '';
    expect(legacy.startsWith('L')).toBe(true);
    expect(base58check.decode(legacy)[0]).toBe(0x30);
    expect(litecoin[2]?.address(0, 0).startsWith('M')).toBe(true);
  });
});

function fixture(name: string): unknown {
  return parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'));
}
const options = (fetch: FetchFn, clock: Clock) => ({
  id: 'litecoinspace',
  http: new HttpClient(new ProviderGate('litecoinspace', DEFAULT_GATE_POLICY, { clock }), { fetch }),
  baseUrl: LITECOINSPACE_API,
  clock,
  network: LITECOIN,
});
const pool = walletAddress('bip122', LTC_POOL_ADDRESS);
const account = fixture('litecoinspace-account.json') as RecordedExchange[];

describeBalanceProviderContract('EsploraBalances (litecoinspace)', {
  create: (fetch, clock) => new EsploraBalances(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [{ name: 'a mining pool payout address', wallet: pool, chains: [LITECOIN_MAINNET], fixtures: account }],
});

describeActivityProviderContract('EsploraActivity (litecoinspace)', {
  create: (fetch, clock) => new EsploraActivity(options(fetch, clock)),
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'a mining pool payout address',
      wallet: pool,
      chains: [LITECOIN_MAINNET],
      fixtures: account,
      expectedActive: [LITECOIN_MAINNET],
    },
  ],
});

describe('Litecoin balances and history', () => {
  const none: HistoryRequest['known'] = () => Promise.resolve(new Set());

  it('reports LTC on Litecoin only, and leaves Bitcoin to its own adapters', async () => {
    const adapter = new EsploraBalances(options(replayFetch(account), new ManualClock()));
    expect(adapter.supportsChain(BITCOIN_MAINNET)).toBe(false);
    const report = await adapter.getBalances({ wallet: pool, chains: [LITECOIN_MAINNET] });
    expect(report.balances[0]).toMatchObject({ chainId: LITECOIN_MAINNET, assetId: LTC });
    expect(report.assets[0]).toMatchObject({ symbol: 'LTC', name: 'Litecoin', decimals: 8 });
  });

  it('reads the newest page and one older page per step, in LTC', async () => {
    const recorded = fixture('litecoinspace-history.json') as {
      states: { first: string };
      exchanges: RecordedExchange[];
    };
    const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
    const adapter = new EsploraHistory({
      ...options(replayFetch(recorded.exchanges), new ManualClock(checkedAt)),
      id: 'litecoinspace-history',
      backfillPages: 1,
    });
    const first = await adapter.syncStep({ wallet: pool, chain: LITECOIN_MAINNET, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions).toHaveLength(50);
    for (const t of first.transactions) {
      expect(t.chainId).toBe(LITECOIN_MAINNET);
      expect(t.feeAsset).toBe(LTC);
    }
    expect(first.assets[0]).toMatchObject({ assetId: LTC, symbol: 'LTC' });
    const second = await adapter.syncStep({ wallet: pool, chain: LITECOIN_MAINNET, known: none, state: first.state });
    expect(second.transactions.length).toBeGreaterThan(0);
  });
});
