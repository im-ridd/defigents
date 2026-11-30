import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, evmChainId, walletAddress, type HistoryRequest, type HistoryStep } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { evmChainByEvmId, type EvmChain } from '../chains.ts';
import { alchemyRpcUrl } from '../rpc.ts';
import { HISTORY_FIXTURE } from '../test-names.ts';
import { AlchemyHistory } from './alchemy-history.ts';
import { rebuildTransaction, type RawEvmReceipt, type RawEvmTransaction, type RawLog } from './rebuild.ts';

function chain(evmId: number): EvmChain {
  const found = evmChainByEvmId(evmId);
  if (!found) throw new Error(`chain ${String(evmId)} missing`);
  return found;
}

const ETHEREUM = chain(1);
const ZKSYNC = chain(324);
const OWNER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const ROUTER = '0x3333333333333333333333333333333333333333';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const DEPOSIT = '0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c';

const topic = (address: string): string => `0x${address.slice(2).padStart(64, '0')}`;
const amount = (value: bigint): string => `0x${value.toString(16).padStart(64, '0')}`;
const transfer = (token: string, from: string, to: string, value: bigint): RawLog => ({
  address: token,
  topics: [TRANSFER, topic(from), topic(to)],
  data: amount(value),
});

function tx(overrides: Partial<RawEvmTransaction> = {}): RawEvmTransaction {
  return { hash: '0xABC', from: OWNER, to: ROUTER, value: 0n, blockNumber: 100n, ...overrides };
}

function receipt(logs: RawLog[], overrides: Partial<RawEvmReceipt> = {}): RawEvmReceipt {
  return { success: true, gasUsed: 21_000n, effectiveGasPrice: 10n, logs, ...overrides };
}

const base = { owner: OWNER, timestamp: new Date('2026-01-01T00:00:00Z'), source: 'test', nativeExact: true };
const usdc = (c: EvmChain) => assetId(c.chainId, 'erc20', USDC);

describe('rebuildTransaction', () => {
  it('a swap: token out, native in from the measured balance change, fee apart', () => {
    const fee = 21_000n * 10n;
    const result = rebuildTransaction({
      ...base,
      chain: ETHEREUM,
      tx: tx(),
      receipt: receipt([transfer(USDC, OWNER, ROUTER, 500n)]),
      // Balance change = refund received from the router minus the fee.
      nativeDelta: 7_000n - fee,
    });
    expect(result.movements).toEqual([
      { assetId: usdc(ETHEREUM), delta: -500n },
      { assetId: ETHEREUM.nativeAsset, delta: 7_000n },
    ]);
    expect(result).toMatchObject({ kind: 'swap', fee, hash: '0xabc', counterparty: ROUTER, complete: true });
  });

  it('wrapping: native out by value, wrapped token in from the Deposit event', () => {
    const weth = ETHEREUM.wrappedNative ?? '';
    const result = rebuildTransaction({
      ...base,
      chain: ETHEREUM,
      tx: tx({ to: weth, value: 1_000n }),
      receipt: receipt([{ address: weth, topics: [DEPOSIT, topic(OWNER)], data: amount(1_000n) }]),
    });
    expect(result.movements).toEqual([
      { assetId: assetId(ETHEREUM.chainId, 'erc20', weth), delta: 1_000n },
      { assetId: ETHEREUM.nativeAsset, delta: -1_000n },
    ]);
    expect(result.kind).toBe('swap');
  });

  it('a token received from someone else: no fee, the sender is the counterparty', () => {
    const result = rebuildTransaction({
      ...base,
      chain: ETHEREUM,
      tx: tx({ from: OTHER, to: USDC }),
      receipt: receipt([transfer(USDC, OTHER, OWNER, 42n)]),
    });
    expect(result).toMatchObject({ kind: 'receive', fee: null, counterparty: OTHER });
    expect(result.movements).toEqual([{ assetId: usdc(ETHEREUM), delta: 42n }]);
  });

  it('a failed transaction moves nothing but still costs the fee (with the L1 fee)', () => {
    const result = rebuildTransaction({
      ...base,
      chain: ETHEREUM,
      tx: tx({ value: 5n }),
      receipt: receipt([transfer(USDC, OWNER, ROUTER, 1n)], { success: false, l1Fee: 3n }),
    });
    expect(result).toMatchObject({ kind: 'failed', status: 'failed', fee: 210_003n, movements: [] });
  });

  it('marks native movements as possibly incomplete when they could not be measured', () => {
    const result = rebuildTransaction({
      ...base,
      nativeExact: false,
      chain: ETHEREUM,
      tx: tx({ value: 9n }),
      receipt: receipt([]),
    });
    expect(result.movements).toEqual([{ assetId: ETHEREUM.nativeAsset, delta: -9n }]);
    expect(result.complete).toBe(false);
  });

  it('zkSync: native moves through logs, the fee is what went to the bootloader minus the refund', () => {
    const native = ZKSYNC.nativeViaLogs?.token ?? '';
    const bootloader = ZKSYNC.nativeViaLogs?.feeCollector ?? '';
    const result = rebuildTransaction({
      ...base,
      chain: ZKSYNC,
      tx: tx({ to: OTHER }),
      receipt: receipt([
        transfer(native, OWNER, bootloader, 1_000n),
        transfer(native, OWNER, OTHER, 5_000n),
        transfer(native, bootloader, OWNER, 300n),
      ]),
    });
    expect(result.fee).toBe(700n);
    expect(result.movements).toEqual([{ assetId: ZKSYNC.nativeAsset, delta: -5_000n }]);
    expect(result.kind).toBe('send');
  });
});

describe('AlchemyHistory (recorded on Ethereum)', () => {
  const recorded = JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../../fixtures/alchemy-history.json'), 'utf8'),
  ) as { states: { first: string; older: string }; exchanges: RecordedExchange[] };
  const history = new AlchemyHistory({
    id: 'alchemy-history',
    http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
      fetch: replayFetch(recorded.exchanges),
      detectRateLimit: isJsonRpcRateLimit,
    }),
    url: alchemyRpcUrl('test-key'),
    pageSize: HISTORY_FIXTURE.pageSize,
  });
  const wallet = walletAddress('eip155', HISTORY_FIXTURE.wallet);
  const none = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
  const step = (state?: string, known: HistoryRequest['known'] = none): Promise<HistoryStep> =>
    history.syncStep({ wallet, chain: ETHEREUM.chainId, known, ...(state ? { state } : {}) });

  function expectWellFormed(result: HistoryStep): void {
    expect(result.transactions.length).toBeGreaterThan(0);
    for (const t of result.transactions) {
      expect(t.hash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(t.timestamp.getTime()).toBeGreaterThan(Date.parse('2015-07-30'));
      expect(t.movements.every((m) => m.delta !== 0n)).toBe(true);
    }
  }

  it('first step: reads a page backwards and returns its progress', async () => {
    const first = await step();
    expectWellFormed(first);
    expect(first.complete).toBe(false);
    expect(first.state).toBe(recorded.states.first);
  });

  it('next step: continues backwards from the stored progress', async () => {
    expectWellFormed(await step(recorded.states.first));
  });

  it('catch-up: reads the blocks after the stored head too', async () => {
    const result = await step(recorded.states.older);
    expectWellFormed(result);
    const head = (JSON.parse(result.state) as { head: string }).head;
    expect(BigInt(head)).toBeGreaterThan(BigInt((JSON.parse(recorded.states.older) as { head: string }).head));
  });

  it('does not rebuild transactions already stored', async () => {
    const all = (hashes: readonly string[]): Promise<ReadonlySet<string>> => Promise.resolve(new Set(hashes));
    const result = await step(recorded.states.first, all);
    expect(result.transactions).toEqual([]);
  });

  it('knows the chains it can read', () => {
    expect(history.supportsChain(ETHEREUM.chainId)).toBe(true);
    expect(history.supportsChain(evmChainId(100))).toBe(false);
  });
});
