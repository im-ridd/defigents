import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, TransferRefusedError } from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  isJsonRpcRateLimit,
  ProviderError,
  ProviderGate,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  describeTransferProviderContract,
  jsonResponse,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { decodeFunctionData, erc20Abi, keccak256, parseTransaction } from 'viem';
import { describe, expect, it } from 'vitest';
import { alchemyRpcUrl } from './rpc.ts';
import { TRANSFER_CASES } from './transfer-cases.ts';
import { EvmTransfers } from './transfers.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/alchemy-transfers.json'), 'utf8'),
) as Record<keyof typeof TRANSFER_CASES | 'status', RecordedExchange[]>;

const RECIPIENT = TRANSFER_CASES.coin.to;
const ARBITRUM = evmChainId(42161);

function transfers(fetch: FetchFn, clock: Clock = new ManualClock()): EvmTransfers {
  const http = new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
  });
  return new EvmTransfers({ id: 'alchemy-rpc', http, url: alchemyRpcUrl(TEST_API_KEY), clock });
}

/** The `result` the fixture of a case recorded for an RPC method (the first one). */
function recorded(name: keyof typeof fixtures, method: string): unknown {
  const exchange = fixtures[name].find((e) => (e.request.body as { method?: string }).method === method);
  return (exchange?.response.body as { result?: unknown }).result;
}

const statusHash = (fixtures.status[0]?.request.body as { params: string[] }).params[0] ?? '';

describeTransferProviderContract('EvmTransfers (Alchemy RPC)', {
  create: (fetch, clock) => transfers(fetch, clock),
  ready: { draft: TRANSFER_CASES.coin, fetch: replayFetch(fixtures.coin) },
  tooMuch: { draft: TRANSFER_CASES.tokenTooMuch, fetch: replayFetch(fixtures.tokenTooMuch) },
  sent: {
    chain: ARBITRUM,
    hash: statusHash,
    sentAt: new Date(),
    fetch: replayFetch(fixtures.status),
    expected: 'confirmed',
  },
  // zkSync's gas units do not fit the signer's checks; Gnosis has no Alchemy RPC.
  unsupportedChain: evmChainId(324),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'exceeded its compute units' } },
});

/** Answers each JSON-RPC method with a fixed body. */
function rpcFetch(answers: Record<string, unknown>): FetchFn {
  return (_url, init) => {
    const { method } = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as { method: string };
    const answer = answers[method];
    if (answer === undefined) return Promise.reject(new Error(`unexpected ${method}`));
    return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, ...answer }));
  };
}

describe('EvmTransfers', () => {
  it('builds an EIP-1559 coin transfer with a fifth more gas than estimated', async () => {
    const prepared = await transfers(replayFetch(fixtures.coin)).prepare(TRANSFER_CASES.coin);
    const tx = parseTransaction(prepared.transaction as `0x02${string}`);
    const estimate = BigInt(recorded('coin', 'eth_estimateGas') as string);
    const base = BigInt((recorded('coin', 'eth_getBlockByNumber') as { baseFeePerGas: string }).baseFeePerGas);
    const tip = BigInt(recorded('coin', 'eth_maxPriorityFeePerGas') as string);
    expect(tx).toMatchObject({ chainId: 42_161, to: RECIPIENT, value: 10n ** 12n });
    // Arbitrum asks no tip: viem reads a zero field as absent.
    expect(tx.maxPriorityFeePerGas ?? 0n).toBe(tip);
    expect(tx.nonce).toBe(Number(BigInt(recorded('coin', 'eth_getTransactionCount') as string)));
    expect(tx.gas).toBe((estimate * 120n + 99n) / 100n);
    expect(tx.maxFeePerGas).toBe(base * 2n + tip);
    expect(prepared.fee).toBe(estimate * (base + tip));
    expect(prepared.maxFee).toBe((tx.gas ?? 0n) * (base * 2n + tip));
  });

  it('sends everything but the worst-case fee for "max" of the coin', async () => {
    const prepared = await transfers(replayFetch(fixtures.coinMax)).prepare(TRANSFER_CASES.coinMax);
    const balance = BigInt(recorded('coinMax', 'eth_getBalance') as string);
    expect(prepared.amount + prepared.maxFee).toBe(balance);
    expect(parseTransaction(prepared.transaction as `0x02${string}`).value).toBe(prepared.amount);
  });

  it('calls the token contract for a token and adds the L1 data fee on Base', async () => {
    const prepared = await transfers(replayFetch(fixtures.token)).prepare(TRANSFER_CASES.token);
    const tx = parseTransaction(prepared.transaction as `0x02${string}`);
    expect(tx.to).toBe('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
    expect(tx.value).toBeUndefined();
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.data ?? '0x' });
    expect(call).toEqual({ functionName: 'transfer', args: [expect.stringMatching(/^0x5290/iu), 1_000_000n] });
    const gasOnly = (tx.gas ?? 0n) * (tx.maxFeePerGas ?? 0n);
    expect(prepared.maxFee).toBeGreaterThan(gasOnly);
  });

  it('turns a reverted estimate into a refusal the user can read', async () => {
    const error = await transfers(replayFetch(fixtures.reverting))
      .prepare(TRANSFER_CASES.reverting)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransferRefusedError);
    expect((error as TransferRefusedError).reason).toBe('rejected');
    expect((error as TransferRefusedError).message).toMatch(/^The network says/u);
  });

  describe('broadcast', () => {
    const signed = '0x02f86b0101';
    const hash = keccak256(signed);

    it('returns the hash of the bytes sent', async () => {
      const adapter = transfers(rpcFetch({ eth_sendRawTransaction: { result: hash } }));
      expect(await adapter.broadcast(ARBITRUM, signed)).toBe(hash);
    });

    it('takes "already known" for a send that went through', async () => {
      const adapter = transfers(
        rpcFetch({
          eth_sendRawTransaction: { error: { code: -32000, message: 'already known' } },
          eth_getTransactionByHash: { result: { hash } },
        }),
      );
      expect(await adapter.broadcast(ARBITRUM, signed)).toBe(hash);
    });

    it('refuses what the node refuses, and keeps an outage an outage', async () => {
      const refused = transfers(
        rpcFetch({
          eth_sendRawTransaction: { error: { code: -32000, message: 'nonce too low' } },
          eth_getTransactionByHash: { result: null },
        }),
      );
      await expect(refused.broadcast(ARBITRUM, signed)).rejects.toMatchObject({ reason: 'rejected' });
      const down = transfers(() => Promise.resolve(jsonResponse(503, {})));
      await expect(down.broadcast(ARBITRUM, signed)).rejects.toBeInstanceOf(ProviderError);
    });
  });

  it('reads what a mined transaction cost, with what some networks ask apart', async () => {
    const mined = { status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x1312d00' };
    const read = (result: unknown) =>
      transfers(rpcFetch({ eth_getTransactionReceipt: { result } })).paidFor(ARBITRUM, statusHash);
    expect(await read(mined)).toBe(420_000_000_000n);
    expect(await read({ ...mined, l1Fee: '0x5' })).toBe(420_000_000_005n);
    expect(await read(null)).toBeUndefined();
    await expect(read({ status: '0x1' })).rejects.toBeInstanceOf(ProviderError);
  });

  it('takes a transaction nobody knows an hour after sending as dropped', async () => {
    const clock = new ManualClock();
    const adapter = transfers(
      rpcFetch({ eth_getTransactionReceipt: { result: null }, eth_getTransactionByHash: { result: null } }),
      clock,
    );
    const sentAt = new Date(clock.now());
    expect(await adapter.status(ARBITRUM, statusHash, sentAt)).toBe('pending');
    clock.advance(61 * 60_000);
    expect(await adapter.status(ARBITRUM, statusHash, sentAt)).toBe('dropped');
  });
});
