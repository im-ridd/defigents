import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { TRON_MAINNET, trc20Token, TRX } from './chain.ts';
import {
  TronGridHistory,
  tronAddressFromHex,
  tronMovements,
  type TronTransaction,
  type TronTransactionInfo,
} from './history.ts';
import { BLACK_HOLE } from './test-wallets.ts';

const OWNER_HEX = 'd1c4bb7b2f39aba5707711719b2236b5b605af2e';
const OWNER = 'TV6MuMXfmLbBqPZvBHdwFsDnQeVfnmiuSi';
const OTHER_HEX = 'a6b0facf3655f61d7d89db8171de7cf2d65ebc7c';
const OTHER = tronAddressFromHex(OTHER_HEX);
const USDT_HEX = 'a614f803b6fd780986a42c78ec9c7f77e6ded13c';
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const TRANSFER = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const pad = (address: string): string => address.padStart(64, '0');
const word = (value: bigint): string => value.toString(16).padStart(64, '0');

function tx(
  type: string,
  value: TronTransaction['raw_data']['contract'][number]['parameter']['value'],
  ret = 'SUCCESS',
) {
  return {
    txID: 'ab'.repeat(32),
    raw_data: { contract: [{ type, parameter: { value } }] },
    ret: [{ contractRet: ret }],
  } satisfies TronTransaction;
}

function info(extra: Partial<TronTransactionInfo> = {}): TronTransactionInfo {
  return { id: 'ab'.repeat(32), fee: 345_000, blockNumber: 88_000_000, blockTimeStamp: 1_795_000_000_000, ...extra };
}

describe('tronAddressFromHex', () => {
  it('reads addresses with or without the prefix and padded, as in logs', () => {
    expect(tronAddressFromHex(OWNER_HEX)).toBe(OWNER);
    expect(tronAddressFromHex(`41${OWNER_HEX}`)).toBe(OWNER);
    expect(tronAddressFromHex(pad(USDT_HEX))).toBe(USDT);
    expect(tronAddressFromHex('00'.repeat(20))).toBe(BLACK_HOLE);
  });
});

describe('tronMovements', () => {
  it('a USDT payment signed by the wallet: tokens out, fee apart', () => {
    const result = tronMovements(
      OWNER,
      tx('TriggerSmartContract', { owner_address: OWNER, contract_address: USDT }),
      info({
        log: [{ address: USDT_HEX, topics: [TRANSFER, pad(OWNER_HEX), pad(OTHER_HEX)], data: word(5_780_000n) }],
      }),
      'test',
    );
    expect(result).toMatchObject({ kind: 'send', fee: 345_000n, counterparty: OTHER, chainId: TRON_MAINNET });
    expect(result.movements).toEqual([{ assetId: trc20Token(USDT), delta: -5_780_000n }]);
  });

  it('TRX received from someone else: no fee, the sender is the counterparty', () => {
    const result = tronMovements(
      OWNER,
      tx('TransferContract', { owner_address: OTHER, to_address: OWNER, amount: 1_080_000 }),
      info(),
      'test',
    );
    expect(result).toMatchObject({ kind: 'receive', fee: null, counterparty: OTHER });
    expect(result.movements).toEqual([{ assetId: TRX, delta: 1_080_000n }]);
  });

  it('a swap: tokens in through an event, TRX back through an internal call', () => {
    const result = tronMovements(
      OWNER,
      tx('TriggerSmartContract', { owner_address: OWNER, contract_address: OTHER }),
      info({
        log: [{ address: USDT_HEX, topics: [TRANSFER, pad(OWNER_HEX), pad(OTHER_HEX)], data: word(1_000_000n) }],
        internal_transactions: [
          {
            caller_address: `41${OTHER_HEX}`,
            transferTo_address: `41${OWNER_HEX}`,
            callValueInfo: [{ callValue: 3_000_000 }],
          },
          { caller_address: `41${OTHER_HEX}`, transferTo_address: `41${OWNER_HEX}`, callValueInfo: [{}] },
        ],
      }),
      'test',
    );
    expect(result.kind).toBe('swap');
    expect(result.movements).toEqual([
      { assetId: trc20Token(USDT), delta: -1_000_000n },
      { assetId: TRX, delta: 3_000_000n },
    ]);
  });

  it('a failed call only costs the fee; staking moves nothing we own', () => {
    const failed = tronMovements(
      OWNER,
      tx('TriggerSmartContract', { owner_address: OWNER, contract_address: USDT }, 'REVERT'),
      info({ log: [{ address: USDT_HEX, topics: [TRANSFER, pad(OWNER_HEX), pad(OTHER_HEX)], data: word(1n) }] }),
      'test',
    );
    expect(failed).toMatchObject({ status: 'failed', kind: 'failed', fee: 345_000n, movements: [] });
    const staked = tronMovements(
      OWNER,
      tx('FreezeBalanceV2Contract', { owner_address: OWNER, frozen_balance: 1_000_000 }),
      info({ fee: 0 }),
      'test',
    );
    expect(staked).toMatchObject({ kind: 'stake', fee: 0n, movements: [] });
  });

  it('voting rewards claimed are a reward (ADR 0026)', () => {
    const result = tronMovements(
      OWNER,
      tx('WithdrawBalanceContract', { owner_address: OWNER }),
      info({ fee: 0, withdraw_amount: 42_000 }),
      'test',
    );
    expect(result).toMatchObject({ kind: 'reward', counterparty: null });
    expect(result.movements).toEqual([{ assetId: TRX, delta: 42_000n }]);
  });
});

describe('TronGridHistory (recorded on TronGrid)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/trongrid-history.json'), 'utf8'),
  ) as { pageSize: number; perStep: number; states: { first: string }; exchanges: RecordedExchange[] };
  const clock = new ManualClock();
  const history = new TronGridHistory({
    http: new HttpClient(new ProviderGate('trongrid', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }, { clock }), {
      fetch: replayFetch(recorded.exchanges),
      preciseIntegers: true,
    }),
    clock,
    pageSize: recorded.pageSize,
    transactionsPerStep: recorded.perStep,
  });
  const wallet = walletAddress('tron', BLACK_HOLE);
  const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

  it('lists both kinds of transactions, then rebuilds them a few per step', async () => {
    const first = await history.syncStep({ wallet, chain: TRON_MAINNET, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions).toHaveLength(recorded.perStep);
    expect(first.assets.some((a) => a.assetId.includes('/trc20:') && a.decimals !== undefined)).toBe(true);
    for (const t of first.transactions) {
      // Nobody can sign for the black hole: it never pays a fee.
      expect(t.fee).toBeNull();
      expect(t.movements.every((m) => m.delta > 0n)).toBe(true);
    }
    const second = await history.syncStep({ wallet, chain: TRON_MAINNET, known: none, state: first.state });
    expect(second.transactions).toHaveLength(recorded.perStep);
    expect(second.complete).toBe(false);
  });

  it('does not rebuild transactions already stored', async () => {
    const all: HistoryRequest['known'] = (hashes) => Promise.resolve(new Set(hashes));
    const result = await history.syncStep({ wallet, chain: TRON_MAINNET, known: all });
    expect(result.transactions).toEqual([]);
  });
});
