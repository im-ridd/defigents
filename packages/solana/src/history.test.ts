import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { ManualClock, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { heliusRpcUrl, SOL, SOLANA_MAINNET, splToken, TOKEN_PROGRAMS } from './chain.ts';
import { ownedTokenAccounts, programsOf, SolanaHistory, solanaMovements, type SolanaTransaction } from './history.ts';
import { PUBLIC_SOLANA_WALLET } from './test-wallet.ts';

const OWNER = 'Owner1111111111111111111111111111111111111';
const OTHER = 'Other1111111111111111111111111111111111111';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

function tx(overrides: Partial<SolanaTransaction['meta']>, payer = OWNER): SolanaTransaction {
  return {
    slot: 300_000_000,
    blockTime: 1_764_000_000,
    meta: { err: null, fee: 5000, preBalances: [0, 0], postBalances: [0, 0], ...overrides },
    transaction: {
      signatures: ['sig1'],
      message: {
        accountKeys: [
          { pubkey: payer, signer: true },
          { pubkey: payer === OWNER ? OTHER : OWNER, signer: false },
        ],
      },
    },
  };
}

const balance = (index: number, owner: string, mint: string, amount: string) => ({
  accountIndex: index,
  mint,
  owner,
  uiTokenAmount: { amount },
});

describe('solanaMovements', () => {
  it('a swap paid by the wallet: token out, token in, SOL apart from the fee', () => {
    const result = solanaMovements(
      OWNER,
      tx({
        preBalances: [1_000_000n, 0],
        postBalances: [1_000_000n - 5000n - 2_039_280n, 0],
        preTokenBalances: [balance(2, OWNER, USDC_MINT, '10000000')],
        postTokenBalances: [balance(2, OWNER, USDC_MINT, '4000000'), balance(3, OWNER, BONK_MINT, '123')],
      }),
      'test',
    );
    expect(result.fee).toBe(5000n);
    expect(result.movements).toEqual([
      { assetId: splToken(USDC_MINT), delta: -6_000_000n },
      { assetId: splToken(BONK_MINT), delta: 123n },
      // The rent of the new token account left the wallet.
      { assetId: SOL, delta: -2_039_280n },
    ]);
    expect(result).toMatchObject({ kind: 'swap', chainId: SOLANA_MAINNET, hash: 'sig1', status: 'success' });
  });

  it('SOL received from someone else: no fee, the payer is the counterparty', () => {
    const result = solanaMovements(OWNER, tx({ preBalances: [9n, 100n], postBalances: [4n, 105n] }, OTHER), 'test');
    expect(result).toMatchObject({ fee: null, kind: 'receive', counterparty: OTHER });
    expect(result.movements).toEqual([{ assetId: SOL, delta: 5n }]);
  });

  it('a failed transaction only costs the fee', () => {
    const result = solanaMovements(
      OWNER,
      tx({ err: { InstructionError: [0, 'Custom'] }, preBalances: [10_000n, 0], postBalances: [5_000n, 0] }),
      'test',
    );
    expect(result).toMatchObject({ status: 'failed', kind: 'failed', fee: 5000n, movements: [] });
  });
});

describe('SolanaHistory (recorded on Helius)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/helius-history.json'), 'utf8'),
  ) as {
    pageSize: number;
    tokenAccounts: number;
    start: number;
    states: { first: string };
    exchanges: RecordedExchange[];
  };
  // The gate's waits advance its own clock; the adapter's stays at the time of the recording.
  const history = new SolanaHistory({
    id: 'helius-history',
    http: new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch: replayFetch(recorded.exchanges),
      detectRateLimit: isJsonRpcRateLimit,
      preciseIntegers: true,
    }),
    url: heliusRpcUrl('test-key'),
    clock: new ManualClock(recorded.start),
    pageSize: recorded.pageSize,
    maxTokenAccounts: recorded.tokenAccounts,
  });
  const wallet = walletAddress('solana', PUBLIC_SOLANA_WALLET);
  const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

  it('reads the signatures of the wallet and of its token accounts, then rebuilds each transaction', async () => {
    const first = await history.syncStep({ wallet, chain: SOLANA_MAINNET, known: none });
    expect(first.transactions.length).toBeGreaterThan(0);
    expect(first.state).toBe(recorded.states.first);
    const { streams } = JSON.parse(first.state) as { streams: Record<string, unknown> };
    expect(Object.keys(streams)).toHaveLength(1 + recorded.tokenAccounts);
    for (const t of first.transactions) {
      expect(t.timestamp.getTime()).toBeGreaterThan(Date.parse('2020-03-16'));
      expect(t.movements.every((m) => m.delta !== 0n)).toBe(true);
    }
    const second = await history.syncStep({ wallet, chain: SOLANA_MAINNET, known: none, state: first.state });
    expect(second.transactions.length).toBeGreaterThan(0);
    expect(second.complete).toBe(false);
  });

  it('does not rebuild transactions already stored', async () => {
    const all: HistoryRequest['known'] = (hashes) => Promise.resolve(new Set(hashes));
    const result = await history.syncStep({ wallet, chain: SOLANA_MAINNET, known: all });
    expect(result.transactions).toEqual([]);
  });

  it('reads again the stored transactions whose programs were never read, and counts them as missing', async () => {
    const all: HistoryRequest['known'] = (hashes) => Promise.resolve(new Set(hashes));
    const signature = recorded.exchanges
      .map((e) => e.request.body as { method?: string; params?: unknown[] } | undefined)
      .find((body) => body?.method === 'getTransaction')?.params?.[0];
    if (typeof signature !== 'string') throw new Error('no transaction recorded');
    const asked: number[] = [];
    const result = await history.syncStep({
      wallet,
      chain: SOLANA_MAINNET,
      known: all,
      unreadPrograms: (limit) => {
        asked.push(limit);
        return Promise.resolve([signature]);
      },
    });
    expect(asked).toEqual([50]);
    expect(result.transactions.map((t) => t.hash)).toEqual([signature]);
    expect(Array.isArray(result.transactions[0]?.programs)).toBe(true);
    expect(result.unreadable).toEqual([]);
  });

  it('keeps the progress of the first version and adds the token accounts', async () => {
    const v1 = JSON.stringify({ v: 1, newest: null, oldest: null, done: false });
    const result = await history.syncStep({ wallet, chain: SOLANA_MAINNET, known: none, state: v1 });
    expect(result.state).toBe(recorded.states.first);
  });
});

describe('programs called (Fase 2 A4)', () => {
  it('lists the programs a transaction called, inner calls included, without the common ones', () => {
    const base = tx({
      innerInstructions: [
        {
          instructions: [
            { programId: 'InnerProgram11111111111111111111111111111111' },
            { programId: TOKEN_PROGRAMS[0] },
          ],
        },
      ],
    });
    const called: SolanaTransaction = {
      ...base,
      transaction: {
        ...base.transaction,
        message: {
          ...base.transaction.message,
          instructions: [
            { programId: 'ComputeBudget111111111111111111111111111111' },
            { programId: 'Perps111111111111111111111111111111111111111' },
            { programId: 'Perps111111111111111111111111111111111111111' },
          ],
        },
      },
    };
    expect(programsOf(called)).toEqual([
      'Perps111111111111111111111111111111111111111',
      'InnerProgram11111111111111111111111111111111',
    ]);
    expect(programsOf(tx({}))).toEqual([]);
    expect(solanaMovements(OWNER, called, 'test').programs).toEqual(programsOf(called));
  });
});

describe('stake accounts (ADR 0026)', () => {
  it("moving SOL into the wallet's own stake account moves nothing: only the fee", () => {
    const delegate = tx({
      preBalances: [10_000_000n, 0],
      postBalances: [10_000_000n - 5000n - 3_000_000n, 3_000_000n],
    });
    const result = solanaMovements(OWNER, delegate, 'test', new Set([OTHER]));
    expect(result).toMatchObject({ kind: 'stake', fee: 5000n, movements: [] });
    // Without knowing the stake account, it looks like a payment.
    expect(solanaMovements(OWNER, delegate, 'test')).toMatchObject({ kind: 'send' });
  });
});

describe('old transactions without the owner of token balances', () => {
  it('leave the tokens out and are marked incomplete', () => {
    const old = tx(
      {
        preTokenBalances: [{ accountIndex: 1, mint: USDC_MINT, uiTokenAmount: { amount: '0' } }],
        postTokenBalances: [{ accountIndex: 1, mint: USDC_MINT, uiTokenAmount: { amount: '18941958' } }],
      },
      OTHER,
    );
    expect(solanaMovements(OWNER, old, 'test')).toMatchObject({ movements: [], complete: false });
  });
});

describe('ownedTokenAccounts', () => {
  it('finds the token accounts of the wallet in the balances, closed ones included', () => {
    const transaction = tx({
      preTokenBalances: [balance(1, OWNER, USDC_MINT, '5')],
      postTokenBalances: [balance(1, OWNER, USDC_MINT, '0'), balance(0, OTHER, USDC_MINT, '5')],
    });
    expect(ownedTokenAccounts(OWNER, transaction)).toEqual([OTHER]);
  });
});
