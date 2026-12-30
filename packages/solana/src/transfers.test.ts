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
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { base58, base64 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { heliusRpcUrl, SOLANA_MAINNET } from './chain.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  compileLegacyMessage,
  instructions,
  SYSTEM_PROGRAM,
} from './message.ts';
import { SOLANA_TRANSFER_CASES as CASES } from './transfer-cases.ts';
import { SolanaTransfers } from './transfers.ts';

const fixtures = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/helius-transfers.json'), 'utf8'),
) as Record<keyof typeof CASES | 'status', RecordedExchange[]>;

function transfers(fetch: FetchFn, clock: Clock = new ManualClock()): SolanaTransfers {
  const http = new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });
  return new SolanaTransfers({ id: 'helius-rpc', http, url: heliusRpcUrl(TEST_API_KEY), clock });
}

/** The `result` the fixture of a case recorded for an RPC method (the last one). */
function recorded(name: keyof typeof fixtures, method: string): unknown {
  const exchange = fixtures[name].findLast((e) => (e.request.body as { method?: string }).method === method);
  return (exchange?.response.body as { result?: unknown }).result;
}

const statusSignature = (fixtures.status[0]?.request.body as { params: [string[]] }).params[0][0] ?? '';

describeTransferProviderContract('SolanaTransfers (Helius RPC)', {
  create: (fetch, clock) => transfers(fetch, clock),
  ready: { draft: CASES.sol, fetch: replayFetch(fixtures.sol) },
  tooMuch: { draft: CASES.tokenTooMuch, fetch: replayFetch(fixtures.tokenTooMuch) },
  sent: {
    chain: SOLANA_MAINNET,
    hash: statusSignature,
    sentAt: new Date(),
    fetch: replayFetch(fixtures.status),
    expected: 'confirmed',
  },
  unsupportedChain: evmChainId(1),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests' } },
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

const blockhashOf = (name: keyof typeof CASES): string =>
  (recorded(name, 'getLatestBlockhash') as { value: { blockhash: string } }).value.blockhash;
const unitsOf = (name: keyof typeof CASES): number =>
  Number((recorded(name, 'simulateTransaction') as { value: { unitsConsumed: bigint } }).value.unitsConsumed);
const has = (message: Uint8Array, address: string): boolean =>
  Buffer.from(message).includes(Buffer.from(base58.decode(address)));

describe('SolanaTransfers', () => {
  it('builds a SOL transfer with a compute limit a fifth above the simulation', async () => {
    const prepared = await transfers(replayFetch(fixtures.sol)).prepare(CASES.sol);
    const limit = Math.ceil((unitsOf('sol') * 120) / 100);
    const expected = compileLegacyMessage(
      CASES.sol.from,
      [
        instructions.computeLimit(limit),
        instructions.computePrice(10_000n),
        instructions.systemTransfer(CASES.sol.from, CASES.sol.to, CASES.sol.amount),
      ],
      blockhashOf('sol'),
    );
    expect(prepared.transaction).toBe(base64.encode(expected));
    expect(prepared.fee).toBe(5000n + BigInt(Math.ceil((limit * 10_000) / 1_000_000)));
  });

  it('sends everything but the fee for "max" of SOL', async () => {
    const prepared = await transfers(replayFetch(fixtures.solMax)).prepare(CASES.solMax);
    // Precise JSON: a number when it fits in 2^53, a bigint beyond.
    const balance = BigInt((recorded('solMax', 'getBalance') as { value: bigint | number }).value);
    expect(prepared.amount + prepared.fee).toBe(balance);
  });

  it("sends a token to the recipient's existing account, opening none", async () => {
    const prepared = await transfers(replayFetch(fixtures.token)).prepare(CASES.token);
    expect(has(base64.decode(prepared.transaction), ASSOCIATED_TOKEN_PROGRAM)).toBe(false);
    expect(prepared.fee).toBeLessThan(10_000n);
  });

  it('opens the token account of a new recipient and counts its rent in the fee', async () => {
    const prepared = await transfers(replayFetch(fixtures.tokenNewAccount)).prepare(CASES.tokenNewAccount);
    expect(has(base64.decode(prepared.transaction), ASSOCIATED_TOKEN_PROGRAM)).toBe(true);
    const rent = BigInt(recorded('tokenNewAccount', 'getMinimumBalanceForRentExemption') as number);
    expect(prepared.fee).toBeGreaterThan(rent);
  });

  it('refuses what the simulation says would fail', async () => {
    const fetch = rpcFetch({
      getBalance: { result: { value: 10_000_000 } },
      getLatestBlockhash: { result: { value: { blockhash: blockhashOf('sol') } } },
      getRecentPrioritizationFees: { result: [] },
      simulateTransaction: {
        result: { value: { err: { InsufficientFundsForRent: { account_index: 1 } }, unitsConsumed: 450, logs: [] } },
      },
    });
    const error = await transfers(fetch)
      .prepare({ ...CASES.sol, amount: 1n })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransferRefusedError);
    expect((error as TransferRefusedError).reason).toBe('rejected');
    expect((error as TransferRefusedError).message).toMatch(/minimum balance/u);
  });

  describe('broadcast', () => {
    const signature = new Uint8Array(64).fill(7);
    const signed = base64.encode(Uint8Array.from([1, ...signature, 9, 9]));
    const expected = base58.encode(signature);

    it('returns the signature of the bytes sent', async () => {
      const adapter = transfers(rpcFetch({ sendTransaction: { result: expected } }));
      expect(await adapter.broadcast(SOLANA_MAINNET, signed)).toBe(expected);
    });

    it('takes "already processed" for a send that went through', async () => {
      const adapter = transfers(
        rpcFetch({
          sendTransaction: { error: { code: -32002, message: 'This transaction has already been processed' } },
          getSignatureStatuses: { result: { value: [{ err: null, confirmationStatus: 'processed' }] } },
        }),
      );
      expect(await adapter.broadcast(SOLANA_MAINNET, signed)).toBe(expected);
    });

    it('refuses what the node refuses, and keeps an outage an outage', async () => {
      const refused = transfers(
        rpcFetch({
          sendTransaction: { error: { code: -32002, message: 'Blockhash not found' } },
          getSignatureStatuses: { result: { value: [null] } },
        }),
      );
      await expect(refused.broadcast(SOLANA_MAINNET, signed)).rejects.toMatchObject({ reason: 'rejected' });
      const down = transfers(() => Promise.resolve(jsonResponse(503, {})));
      await expect(down.broadcast(SOLANA_MAINNET, signed)).rejects.toBeInstanceOf(ProviderError);
    });
  });

  it('reads what a transaction cost', async () => {
    const read = (result: unknown) =>
      transfers(rpcFetch({ getTransaction: { result } })).paidFor(SOLANA_MAINNET, statusSignature);
    expect(await read({ slot: 1, meta: { fee: 13_026, err: null } })).toBe(13_026n);
    expect(await read(null)).toBeUndefined();
  });

  it('takes a signature nobody knows once its blockhash expired as dropped, and an error as failed', async () => {
    const clock = new ManualClock();
    const unknown = transfers(rpcFetch({ getSignatureStatuses: { result: { value: [null] } } }), clock);
    const sentAt = new Date(clock.now());
    expect(await unknown.status(SOLANA_MAINNET, statusSignature, sentAt)).toBe('pending');
    clock.advance(4 * 60_000);
    expect(await unknown.status(SOLANA_MAINNET, statusSignature, sentAt)).toBe('dropped');
    const failed = transfers(
      rpcFetch({
        getSignatureStatuses: {
          result: { value: [{ err: { InstructionError: [2, 'Custom'] }, confirmationStatus: 'confirmed' }] },
        },
      }),
    );
    expect(await failed.status(SOLANA_MAINNET, statusSignature, sentAt)).toBe('failed');
  });
});

describe('compileLegacyMessage', () => {
  it('puts the payer first, signers before the rest and programs read-only', () => {
    const payer = CASES.sol.from;
    const message = compileLegacyMessage(
      payer,
      [instructions.computeLimit(1000), instructions.systemTransfer(payer, CASES.sol.to, 1n)],
      blockhashOf('sol'),
    );
    // One signer (writable), no read-only signer, two read-only programs.
    expect([...message.subarray(0, 4)]).toEqual([1, 0, 2, 4]);
    const keys = [0, 1, 2, 3].map((i) => base58.encode(message.subarray(4 + i * 32, 36 + i * 32)));
    expect(keys).toEqual([payer, CASES.sol.to, COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM]);
  });
});
