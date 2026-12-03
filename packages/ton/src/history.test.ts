import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeTonAddress, tonFriendlyAddress, walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { jettonToken, TON, TON_MAINNET } from './chain.ts';
import { TonApiHistory, tonMovements, type TonEvent } from './history.ts';
import { TON_FOUNDATION } from './test-wallets.ts';

const ME_RAW = `0:${'a'.repeat(64)}`;
const ME = normalizeTonAddress(ME_RAW) ?? '';
const OTHER_RAW = `0:${'b'.repeat(64)}`;
const USDT_MASTER = `0:${'c'.repeat(64)}`;
const usdt = { address: USDT_MASTER, symbol: 'USD₮', decimals: 6, verification: 'whitelist' };

function event(actions: TonEvent['actions'], extra: number): TonEvent {
  return {
    event_id: 'e'.repeat(64),
    timestamp: 1_796_000_000,
    lt: 120_000_000_000_001,
    in_progress: false,
    extra,
    actions,
  };
}

describe('tonMovements', () => {
  it('TON sent by the wallet: the amount out, the fee from `extra`', () => {
    const result = tonMovements(
      ME,
      event(
        [
          {
            type: 'TonTransfer',
            status: 'ok',
            TonTransfer: { sender: { address: ME_RAW }, recipient: { address: OTHER_RAW }, amount: 1_500_000_000 },
          },
        ],
        -2_500_000,
      ),
      'test',
    );
    expect(result).toMatchObject({
      kind: 'send',
      fee: 2_500_000n,
      counterparty: tonFriendlyAddress(normalizeTonAddress(OTHER_RAW) ?? ''),
      chainId: TON_MAINNET,
    });
    expect(result.movements).toEqual([{ assetId: TON, delta: -1_500_000_000n }]);
  });

  it('a jetton received from someone else: no fee, the gas to receive is left out', () => {
    const result = tonMovements(
      ME,
      event(
        [
          {
            type: 'JettonTransfer',
            status: 'ok',
            JettonTransfer: {
              sender: { address: OTHER_RAW },
              recipient: { address: ME_RAW },
              amount: '5000000',
              jetton: usdt,
            },
          },
        ],
        -614,
      ),
      'test',
    );
    expect(result).toMatchObject({ kind: 'receive', fee: null, complete: true });
    expect(result.movements).toEqual([{ assetId: jettonToken(USDT_MASTER), delta: 5_000_000n }]);
  });

  it('a swap: TON in, a jetton back; excess gas returned is TON received', () => {
    const result = tonMovements(
      ME,
      event(
        [
          {
            type: 'JettonSwap',
            status: 'ok',
            JettonSwap: {
              user_wallet: { address: ME_RAW },
              amount_in: '',
              amount_out: '7000000',
              ton_in: 2_000_000_000,
              jetton_master_out: usdt,
            },
          },
        ],
        150_000_000,
      ),
      'test',
    );
    expect(result).toMatchObject({ kind: 'swap', fee: 0n });
    expect(result.movements).toEqual([
      { assetId: TON, delta: -1_850_000_000n },
      { assetId: jettonToken(USDT_MASTER), delta: 7_000_000n },
    ]);
  });

  it('marks actions it cannot read as incomplete, and failed events as failed', () => {
    const unknown = tonMovements(ME, event([{ type: 'Purchase', status: 'ok', Purchase: {} }], -1000), 'test');
    expect(unknown.complete).toBe(false);
    const failed = tonMovements(
      ME,
      event(
        [
          {
            type: 'TonTransfer',
            status: 'failed',
            TonTransfer: { sender: { address: ME_RAW }, recipient: { address: OTHER_RAW }, amount: 1 },
          },
        ],
        -3000,
      ),
      'test',
    );
    // Nothing moved, but the wallet started it: the fee is still paid.
    expect(failed).toMatchObject({ status: 'failed', kind: 'failed', movements: [], fee: 3000n });
  });
});

describe('staking (ADR 0026)', () => {
  const deposit = (implementation: string) =>
    event(
      [
        {
          type: 'DepositStake',
          status: 'ok',
          DepositStake: {
            staker: { address: ME_RAW },
            pool: { address: OTHER_RAW },
            amount: 50_000_000_000,
            implementation,
          },
        },
      ],
      -100_000_000,
    );

  it('TON into a nominator pool stay the wallet’s: only the fee', () => {
    expect(tonMovements(ME, deposit('whales'), 'test')).toMatchObject({
      kind: 'stake',
      fee: 100_000_000n,
      movements: [],
    });
  });

  it('liquid staking gives a jetton for the TON: the TON leave', () => {
    const result = tonMovements(ME, deposit('liquidTF'), 'test');
    expect(result.movements).toEqual([{ assetId: TON, delta: -50_000_000_000n }]);
  });
});

describe('TonApiHistory (recorded on TonAPI)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/tonapi-history.json'), 'utf8'),
  ) as { pageSize: number; states: { first: string }; exchanges: RecordedExchange[] };
  const clock = new ManualClock();
  const history = new TonApiHistory({
    http: new HttpClient(new ProviderGate('tonapi', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }, { clock }), {
      fetch: replayFetch(recorded.exchanges),
      preciseIntegers: true,
    }),
    clock,
    pageSize: recorded.pageSize,
  });
  const wallet = walletAddress('ton', normalizeTonAddress(TON_FOUNDATION) ?? '');
  const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

  it('reads a page of events per step, then catches up and goes further back', async () => {
    const first = await history.syncStep({ wallet, chain: TON_MAINNET, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions).toHaveLength(recorded.pageSize);
    for (const t of first.transactions) expect(t.timestamp.getTime()).toBeGreaterThan(Date.parse('2019-11-15'));
    const second = await history.syncStep({ wallet, chain: TON_MAINNET, known: none, state: first.state });
    expect(second.transactions).toHaveLength(recorded.pageSize);
    expect(second.complete).toBe(false);
  });

  it('does not return events already stored', async () => {
    const all: HistoryRequest['known'] = (hashes) => Promise.resolve(new Set(hashes));
    const result = await history.syncStep({ wallet, chain: TON_MAINNET, known: all });
    expect(result.transactions).toEqual([]);
  });
});
