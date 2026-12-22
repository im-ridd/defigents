import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, evmChainId, walletAddress, type HistoryRequest, type HistoryStep } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import { describeHistoryLowerBoundContract, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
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
const MINT = '0x0f6798a560793a54c3bcfe86a93cde1e73087d944c0ea20544137d4121396885';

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

  it('zkSync: a deposit from L1 is minted (deposit and gas refund), and a failed call still pays its fee', () => {
    const native = ZKSYNC.nativeViaLogs?.token ?? '';
    const bootloader = ZKSYNC.nativeViaLogs?.feeCollector ?? '';
    const mint = (value: bigint): RawLog => ({ address: native, topics: [MINT, topic(OWNER)], data: amount(value) });
    const deposit = rebuildTransaction({
      ...base,
      chain: ZKSYNC,
      tx: tx({ value: 30_000n }),
      receipt: receipt([mint(30_000n), transfer(native, OWNER, OWNER, 30_000n), mint(177n)]),
    });
    expect(deposit.movements).toEqual([{ assetId: ZKSYNC.nativeAsset, delta: 30_177n }]);
    expect(deposit.kind).toBe('receive');
    const failed = rebuildTransaction({
      ...base,
      chain: ZKSYNC,
      tx: tx(),
      receipt: receipt(
        [
          transfer(native, OWNER, bootloader, 2_345n),
          transfer(native, bootloader, OWNER, 608n),
          transfer(native, bootloader, OWNER, 1_669n),
        ],
        { success: false },
      ),
    });
    expect(failed).toMatchObject({ status: 'failed', fee: 68n, movements: [] });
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
    // Sonic answers Alchemy's RPC calls, not its Transfers API.
    expect(history.supportsChain(evmChainId(146))).toBe(false);
  });
});

describeHistoryLowerBoundContract('AlchemyHistory', {
  create: (fetch, clock) =>
    new AlchemyHistory({
      id: 'alchemy-history',
      http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY, { clock }), {
        fetch,
        detectRateLimit: isJsonRpcRateLimit,
      }),
      url: alchemyRpcUrl('test-key'),
      pageSize: HISTORY_FIXTURE.pageSize,
      clock,
    }),
  fixtures: (
    JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures/alchemy-history.json'), 'utf8')) as {
      exchanges: RecordedExchange[];
    }
  ).exchanges,
  // Inside the first recorded page of each side: the older transfers of that page are left out.
  request: {
    wallet: walletAddress('eip155', HISTORY_FIXTURE.wallet),
    chain: ETHEREUM.chainId,
    notBefore: new Date('2026-12-01T00:00:00Z'),
  },
});

describe('AlchemyHistory native balance changes', () => {
  const A = `0x${'a'.repeat(64)}`;
  const B = `0x${'b'.repeat(64)}`;
  const BLOCK = 100n;
  const hexOf = (n: bigint): string => `0x${n.toString(16)}`;

  /** A chain where the wallet sent `sentInBlock` transactions in block 100: A (found by its transfer), then B (failed). */
  function simulated(sentInBlock: 1 | 2): { fetch: FetchFn; balanceCalls: () => number } {
    let balanceCalls = 0;
    const txs = sentInBlock === 2 ? [A, B] : [A];
    const answers: Record<string, (params: unknown[]) => unknown> = {
      eth_blockNumber: () => '0xc8',
      alchemy_getAssetTransfers: (params) => {
        const query = params[0] as Record<string, string>;
        const transfer = {
          hash: A,
          blockNum: hexOf(BLOCK),
          category: 'external',
          asset: 'ETH',
          rawContract: { address: null, decimal: null },
          metadata: { blockTimestamp: '2026-01-01T00:00:00Z' },
        };
        return { transfers: query.fromAddress ? [transfer] : [] };
      },
      eth_getTransactionByHash: (params) => ({
        hash: params[0],
        from: OWNER,
        to: OTHER,
        value: '0x1',
        blockNumber: hexOf(BLOCK),
        nonce: params[0] === A ? '0x0' : '0x1',
      }),
      eth_getTransactionReceipt: (params) => ({
        status: params[0] === A ? '0x1' : '0x0',
        gasUsed: '0x5208',
        effectiveGasPrice: '0x1',
        logs: [],
      }),
      eth_getTransactionCount: (params) => (BigInt(String(params[1])) >= BLOCK ? hexOf(BigInt(sentInBlock)) : '0x0'),
      eth_getBalance: (params) => {
        balanceCalls++;
        // Before the block: the value sent plus the fee of every transaction sent in it.
        const spent = 1n + BigInt(sentInBlock) * 21_000n;
        return BigInt(String(params[1])) >= BLOCK ? '0x0' : hexOf(spent);
      },
      eth_getBlockByNumber: (params) => ({
        number: params[0],
        timestamp: '0x6955b900',
        transactions: txs.map((hash, nonce) => ({ hash, from: OWNER, nonce: hexOf(BigInt(nonce)) })),
      }),
    };
    const fetch: FetchFn = (_url, init) => {
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        method: string;
        params: unknown[];
      };
      const answer = answers[body.method];
      if (!answer) return Promise.reject(new Error(`unexpected ${body.method}`));
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answer(body.params) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    return { fetch, balanceCalls: () => balanceCalls };
  }

  async function run(sentInBlock: 1 | 2): Promise<{ step: HistoryStep; balanceCalls: number }> {
    const rpc = simulated(sentInBlock);
    const history = new AlchemyHistory({
      id: 'alchemy-history',
      http: new HttpClient(new ProviderGate('alchemy', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }), {
        fetch: rpc.fetch,
        detectRateLimit: isJsonRpcRateLimit,
      }),
      url: alchemyRpcUrl('test-key'),
    });
    const step = await history.syncStep({
      wallet: walletAddress('eip155', OWNER),
      chain: ETHEREUM.chainId,
      known: () => Promise.resolve(new Set<string>()),
    });
    return { step, balanceCalls: rpc.balanceCalls() };
  }

  it('measures the balance change when the transaction is the only one the wallet sent in its block', async () => {
    const { step, balanceCalls } = await run(1);
    expect(balanceCalls).toBe(2);
    expect(step.transactions[0]).toMatchObject({ hash: A, complete: true, fee: 21_000n });
    expect(step.transactions[0]?.movements).toEqual([{ assetId: ETHEREUM.nativeAsset, delta: -1n }]);
  });

  it('does not take the fee of another transaction of the same block, even one found later', async () => {
    const { step, balanceCalls } = await run(2);
    expect(balanceCalls).toBe(0);
    const a = step.transactions.find((t) => t.hash === A);
    expect(a).toMatchObject({ complete: false, fee: 21_000n });
    expect(a?.movements).toEqual([{ assetId: ETHEREUM.nativeAsset, delta: -1n }]);
    expect(step.transactions.find((t) => t.hash === B)).toMatchObject({
      status: 'failed',
      fee: 21_000n,
      movements: [],
    });
  });
});
