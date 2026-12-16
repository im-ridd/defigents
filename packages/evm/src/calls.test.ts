import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, TransferRefusedError } from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  isJsonRpcRateLimit,
  ProviderGate,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  describeChainCallContract,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { decodeFunctionData, erc20Abi, parseTransaction } from 'viem';
import { describe, expect, it } from 'vitest';
import { drpcUrl } from './rpc.ts';
import { ALLOWANCE_CASE, CALL_CASES } from './transfer-cases.ts';
import { EvmTransfers } from './transfers.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/drpc-calls.json'), 'utf8'),
) as Record<keyof typeof CALL_CASES | 'allowance', RecordedExchange[]>;

const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';

function calls(fetch: FetchFn, clock: Clock = new ManualClock()): EvmTransfers {
  const http = new HttpClient(new ProviderGate('drpc', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
  });
  return new EvmTransfers({ id: 'drpc', http, url: drpcUrl(TEST_API_KEY), clock });
}

/** The `result` the fixture of a case recorded for an RPC method (the first one). */
function recorded(name: keyof typeof fixtures, method: string): unknown {
  const exchange = fixtures[name].find((e) => (e.request.body as { method?: string }).method === method);
  return (exchange?.response.body as { result?: unknown }).result;
}

describeChainCallContract('EvmTransfers (dRPC)', {
  create: (fetch, clock) => calls(fetch, clock),
  ready: { draft: CALL_CASES.approve, fetch: replayFetch(fixtures.approve) },
  failing: { draft: CALL_CASES.reverting, fetch: replayFetch(fixtures.reverting) },
  allowance: { ...ALLOWANCE_CASE, fetch: replayFetch(fixtures.allowance) },
  unsupportedChain: evmChainId(324),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'rate limited' } },
});

describe('EvmTransfers calls', () => {
  it('sends the call as asked, with a fifth more gas than estimated', async () => {
    const prepared = await calls(replayFetch(fixtures.approve)).prepareCall(CALL_CASES.approve);
    const tx = parseTransaction(prepared.transaction as `0x02${string}`);
    const estimate = BigInt(recorded('approve', 'eth_estimateGas') as string);
    expect(tx).toMatchObject({ chainId: 42_161, to: USDC });
    expect(tx.value ?? 0n).toBe(0n);
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data ?? '0x' })).toEqual({
      functionName: 'approve',
      args: [expect.stringMatching(/^0x6131b5fae19ea4f9d964eac0408e4408b66337b5$/iu), 1_000_000n],
    });
    expect(tx.gas).toBe((estimate * 120n + 99n) / 100n);
    expect(tx.nonce).toBe(Number(BigInt(recorded('approve', 'eth_getTransactionCount') as string)));
  });

  it('refuses a call that would revert, in words', async () => {
    const error = await calls(replayFetch(fixtures.reverting))
      .prepareCall(CALL_CASES.reverting)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransferRefusedError);
    expect((error as TransferRefusedError).message).toMatch(/^The network says this call would fail/u);
  });

  it('refuses a Solana call and malformed EVM calls', async () => {
    const silent = calls(() => Promise.reject(new Error('no call expected')));
    const solana = { family: 'solana', instructions: [], lookupTables: [], staticAccounts: [] } as const;
    const refused = await silent.prepareCall({ ...CALL_CASES.approve, call: solana }).catch((e: unknown) => e);
    expect((refused as TransferRefusedError).reason).toBe('unsupported');
    const upper = { family: 'eip155', to: USDC.toUpperCase(), data: '0x', value: 0n } as const;
    await expect(silent.prepareCall({ ...CALL_CASES.approve, call: upper })).rejects.toBeInstanceOf(TypeError);
  });

  it('reads the allowance the token answers', async () => {
    const { chain, token, owner, spender } = ALLOWANCE_CASE;
    const expected = BigInt(recorded('allowance', 'eth_call') as string);
    expect(await calls(replayFetch(fixtures.allowance)).allowance(chain, token, owner, spender)).toBe(expected);
  });
});
