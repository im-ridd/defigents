import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId } from '@defigents/core';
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
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { base58, base64 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { heliusRpcUrl } from './chain.ts';
import { COMPUTE_BUDGET_PROGRAM, compileV0Message, readLookupTable, SYSTEM_PROGRAM } from './message.ts';
import { SOLANA_CALL_CASES as CASES, SOLANA_CALL_TABLE } from './transfer-cases.ts';
import { SolanaTransfers } from './transfers.ts';

const fixtures = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/helius-calls.json'), 'utf8'),
) as Record<keyof typeof CASES, RecordedExchange[]>;

function calls(fetch: FetchFn, clock: Clock = new ManualClock()): SolanaTransfers {
  const http = new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });
  return new SolanaTransfers({ id: 'helius-rpc', http, url: heliusRpcUrl(TEST_API_KEY), clock });
}

/** The parts of a v0 message the tests look at. */
function readV0(message: Uint8Array): { header: number[]; statics: string[] } {
  expect(message[0]).toBe(0x80);
  const header = [...message.subarray(1, 4)];
  const count = message[4] ?? 0;
  const statics: string[] = [];
  for (let i = 0; i < count; i++) statics.push(base58.encode(message.subarray(5 + i * 32, 37 + i * 32)));
  return { header, statics };
}

const key = (seed: number): string => base58.encode(new Uint8Array(32).fill(seed));

describeChainCallContract('SolanaTransfers (Helius RPC)', {
  create: (fetch, clock) => calls(fetch, clock),
  ready: { draft: CASES.ready, fetch: replayFetch(fixtures.ready) },
  failing: { draft: CASES.failing, fetch: replayFetch(fixtures.failing) },
  unsupportedChain: evmChainId(1),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests' } },
});

describe('SolanaTransfers calls', () => {
  it('compiles a v0 message: budget first, the wallet written out, the rest from the lookup table', async () => {
    const prepared = await calls(replayFetch(fixtures.ready)).prepareCall(CASES.ready);
    const message = base64.decode(prepared.transaction);
    const { header, statics } = readV0(message);
    expect(header).toEqual([1, 0, 2]);
    expect(statics[0]).toBe(CASES.ready.from);
    expect(statics).toContain(COMPUTE_BUDGET_PROGRAM);
    expect(statics).toContain(SYSTEM_PROGRAM);
    expect(statics).not.toContain(SOLANA_CALL_TABLE.inTable);
    // One lookup: the table, no writable account, one read-only one (index 0).
    expect(base58.encode(message.subarray(message.length - 35, message.length - 3))).toBe(SOLANA_CALL_TABLE.address);
    expect([...message.subarray(message.length - 3)]).toEqual([0, 1, 0]);
    expect(prepared.fee).toBe(prepared.maxFee);
  });

  it('refuses Solana calls on other chains and EVM calls', async () => {
    const silent = calls(() => Promise.reject(new Error('no call expected')));
    const evm = { family: 'eip155', to: '0x0000000000000000000000000000000000000001', data: '0x', value: 0n } as const;
    await expect(silent.prepareCall({ ...CASES.ready, call: evm })).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(silent.allowance()).rejects.toMatchObject({ reason: 'unsupported' });
  });
});

describe('compileV0Message', () => {
  const payer = key(1);
  const [own, pool, vault, program, table] = [key(2), key(3), key(4), key(5), key(6)];
  const instruction = {
    program,
    accounts: [
      { address: payer, signer: true, writable: true },
      { address: own, signer: false, writable: true },
      { address: pool, signer: false, writable: true },
      { address: vault, signer: false, writable: false },
    ],
    data: Uint8Array.of(7),
  };
  const blockhash = key(9);

  it('keeps the accounts asked written out and takes the others from the table, writable first', () => {
    const tables = [{ address: table, addresses: [vault, own, pool] }];
    const message = compileV0Message(payer, [instruction], tables, new Set([own]), blockhash);
    const { header, statics } = readV0(message);
    expect(statics).toEqual([payer, own, program]);
    expect(header).toEqual([1, 0, 1]);
    // Instruction: program index 2, four accounts: payer 0, own 1, pool 3 (loaded writable), vault 4 (loaded read-only).
    const body = message.subarray(5 + 3 * 32 + 32);
    expect([...body.subarray(0, 9)]).toEqual([1, 2, 4, 0, 1, 3, 4, 1, 7]);
    // The lookup: pool (index 2) writable, vault (index 0) read-only.
    expect([...message.subarray(message.length - 4)]).toEqual([1, 2, 1, 0]);
  });

  it('writes out what no table holds, and the programs and signers always', () => {
    const tables = [{ address: table, addresses: [program, payer] }];
    const message = compileV0Message(payer, [instruction], tables, new Set(), blockhash);
    expect(readV0(message).statics).toEqual([payer, own, pool, vault, program]);
    expect(message[message.length - 1]).toBe(0);
  });
});

describe('readLookupTable', () => {
  function account(deactivation: bigint, addresses: readonly string[]): Uint8Array {
    const data = new Uint8Array(56 + addresses.length * 32);
    const view = new DataView(data.buffer);
    view.setUint32(0, 1, true);
    view.setBigUint64(4, deactivation, true);
    addresses.forEach((a, i) => {
      data.set(base58.decode(a), 56 + i * 32);
    });
    return data;
  }

  it('reads the addresses of an active table, and nothing of a closing one', () => {
    const addresses = [key(2), key(3)];
    expect(readLookupTable(key(6), account(0xffff_ffff_ffff_ffffn, addresses))).toEqual({
      address: key(6),
      addresses,
    });
    expect(readLookupTable(key(6), account(5n, addresses))).toBeUndefined();
    expect(readLookupTable(key(6), Uint8Array.of(1, 2, 3))).toBeUndefined();
  });
});
