import { evmChainId, TransferRefusedError, type ChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { jsonResponse, ManualClock, parsePreciseJson, type RecordedExchange } from '@defigents/providers/testing';
import { base58, base64 } from '@scure/base';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_CASES, runAccountCases } from './account-cases.ts';
import { SOL, SOLANA_MAINNET, SOLANA_PUBLIC_RPC, splToken, TOKEN_PROGRAMS } from './chain.ts';
import { associatedTokenAccount, compileLegacyMessage, instructions } from './message.ts';
import { SolanaTokenAccounts } from './token-accounts.ts';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const key = (byte: number): string => base58.encode(new Uint8Array(32).fill(byte));
const [ADDRESS, GAS_WALLET, USER] = [key(7), key(8), key(9)];
const BLOCKHASH = key(5);
const [CLASSIC, NEWER] = TOKEN_PROGRAMS;
/** What mainnet asked on 2027-01-01, by size. */
const RENTS: Readonly<Record<number, number>> = { 0: 329_600, 165: 754_475, 170: 767_350 };
const UNITS = 10_000;
const LIMIT = 12_000;
const FEE = 5000n + 120n;

interface Chain {
  lamports?: number;
  /** Programs of the accounts that exist. */
  owners?: Record<string, string>;
  /** Token accounts of the address. */
  tokens?: { address: string; program: string; amount: string }[];
  /** Refuses a message for what it holds. */
  fails?: (message: Uint8Array) => object | null;
}

function node({ lamports = 1_000_000, owners = {}, tokens = [], fails = () => null }: Chain) {
  const methods: string[] = [];
  const answers: Record<string, (params: [unknown, { programId?: string }]) => unknown> = {
    getBalance: () => ({ value: lamports }),
    getLatestBlockhash: () => ({ value: { blockhash: BLOCKHASH } }),
    getRecentPrioritizationFees: () => [],
    getMinimumBalanceForRentExemption: ([size]) => RENTS[size as number],
    getAccountInfo: ([address]) => {
      const owner = owners[address as string];
      return { value: owner === undefined ? null : { owner, data: ['', 'base64'] } };
    },
    getTokenAccountsByOwner: ([, { programId }]) => ({
      value: tokens
        .filter(({ program }) => program === programId)
        .map(({ address, program, amount }) => ({
          pubkey: address,
          account: {
            lamports: 754_475,
            owner: program,
            data: { parsed: { info: { mint: USDC, tokenAmount: { amount, decimals: 6 } } } },
          },
        })),
    }),
    simulateTransaction: ([transaction]) => ({
      value: { err: fails(base64.decode(transaction as string)), unitsConsumed: UNITS, logs: [] },
    }),
  };
  const fetch: FetchFn = (_url, init) => {
    const { method, params } = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      method: string;
      params: [unknown, { programId?: string }];
    };
    methods.push(method);
    return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: answers[method]?.(params) }));
  };
  const clock = new ManualClock();
  const http = new HttpClient(new ProviderGate('solana-rpc', DEFAULT_GATE_POLICY, { clock }), {
    fetch,
    preciseIntegers: true,
  });
  return {
    methods,
    clock,
    accounts: new SolanaTokenAccounts({ id: 'solana-rpc', http, url: SOLANA_PUBLIC_RPC, clock }),
  };
}

const budget = [instructions.computeLimit(LIMIT), instructions.computePrice(10_000n)];
const has = (message: Uint8Array, address: string): boolean =>
  Buffer.from(message).includes(Buffer.from(base58.decode(address)));
const empty = (mint: string, program: string = CLASSIC) => ({
  address: associatedTokenAccount(ADDRESS, mint, program),
  program,
  amount: '0',
});

describe('the token accounts of an address used once', () => {
  it('asks the network what an account holds, once an hour', async () => {
    const { accounts, methods, clock } = node({});
    const rents = { least: 329_600n, token: 767_350n };
    expect(await accounts.rents(SOLANA_MAINNET)).toEqual(rents);
    expect(await accounts.rents(SOLANA_MAINNET)).toEqual(rents);
    expect(methods).toHaveLength(2);
    clock.advance(3_600_001);
    await accounts.rents(SOLANA_MAINNET);
    expect(methods).toHaveLength(4);
  });

  it('tells what paying somebody for the first time takes, in each token program', async () => {
    const cost = (owners: Record<string, string>, asset = splToken(USDC)) =>
      node({ owners }).accounts.openingCost({ chain: SOLANA_MAINNET, asset, owner: USER });
    expect(await cost({ [USDC]: CLASSIC })).toBe(754_475n);
    expect(await cost({ [USDC]: NEWER })).toBe(767_350n);
    expect(await cost({ [USDC]: CLASSIC, [associatedTokenAccount(USER, USDC, CLASSIC)]: CLASSIC })).toBe(0n);
    expect(await cost({}, SOL)).toBe(0n);
    await expect(cost({ [USDC]: key(1) })).rejects.toMatchObject({ reason: 'unsupported' });
  });

  it('opens the account of another, paid by who asks', async () => {
    const { accounts } = node({ owners: { [USDC]: CLASSIC } });
    const opening = { chain: SOLANA_MAINNET, asset: splToken(USDC), owner: ADDRESS, payer: GAS_WALLET };
    const account = associatedTokenAccount(ADDRESS, USDC, CLASSIC);
    const create = instructions.createAccountIdempotent({ program: CLASSIC, mint: USDC }, GAS_WALLET, account, ADDRESS);
    expect(await accounts.prepareOpening(opening)).toEqual({
      chain: SOLANA_MAINNET,
      asset: splToken(USDC),
      amount: 754_475n,
      fee: FEE,
      maxFee: FEE,
      transaction: base64.encode(compileLegacyMessage(GAS_WALLET, [...budget, create], BLOCKHASH)),
    });
    const poor = node({ owners: { [USDC]: CLASSIC }, lamports: 754_475 });
    await expect(poor.accounts.prepareOpening(opening)).rejects.toMatchObject({ reason: 'insufficient-funds' });
  });

  it('closes the empty ones and sends everything away, leaving nothing', async () => {
    const [usdc, usdt] = [empty(USDC), empty(USDT, NEWER)];
    const full = { address: key(3), program: CLASSIC, amount: '5' };
    const { accounts } = node({ tokens: [usdc, usdt, full] });
    const draft = { chain: SOLANA_MAINNET, from: ADDRESS, to: GAS_WALLET, amount: 'max' as const };
    const all = 1_000_000n + 2n * 754_475n - FEE;
    const message = (amount: bigint) =>
      compileLegacyMessage(
        ADDRESS,
        [
          ...budget,
          instructions.closeAccount(CLASSIC, usdc.address, ADDRESS),
          instructions.closeAccount(NEWER, usdt.address, ADDRESS),
          instructions.systemTransfer(ADDRESS, GAS_WALLET, amount),
        ],
        BLOCKHASH,
      );
    const emptied = await accounts.prepareEmptying(draft);
    expect(emptied).toMatchObject({ asset: SOL, amount: all, fee: FEE });
    expect(emptied.transaction).toBe(base64.encode(message(all)));
    // Only a part of the coin: the rents go with it.
    const part = await accounts.prepareEmptying({ ...draft, amount: 300n });
    expect(part.transaction).toBe(base64.encode(message(300n + 2n * 754_475n)));
  });

  it('leaves where it is the account that the network does not close', async () => {
    const stuck = empty(USDC);
    const fails = (message: Uint8Array) => (has(message, stuck.address) ? { InstructionError: [2, 'Custom'] } : null);
    const { accounts } = node({ tokens: [stuck], fails });
    const draft = { chain: SOLANA_MAINNET, from: ADDRESS, to: GAS_WALLET, amount: 'max' as const };
    expect((await accounts.prepareEmptying(draft)).amount).toBe(1_000_000n - FEE);
    const never = node({ tokens: [stuck], fails: () => ({ InstructionError: [2, 'Custom'] }) });
    await expect(never.accounts.prepareEmptying(draft)).rejects.toMatchObject({ reason: 'rejected' });
  });

  it('refuses without the SOL for the fee, which the rents cannot pay, and on another chain', async () => {
    const draft = { chain: SOLANA_MAINNET, from: ADDRESS, to: GAS_WALLET, amount: 'max' as const };
    const dry = node({ lamports: 0, tokens: [empty(USDC)] }).accounts;
    await expect(dry.prepareEmptying(draft)).rejects.toMatchObject({ reason: 'insufficient-funds' });
    const few = node({ lamports: 100_000 }).accounts;
    await expect(few.prepareEmptying({ ...draft, amount: 99_999n })).rejects.toBeInstanceOf(TransferRefusedError);
    const elsewhere: ChainId = evmChainId(1);
    await expect(few.prepareEmptying({ ...draft, chain: elsewhere })).rejects.toMatchObject({ reason: 'unsupported' });
  });
});

/** The recorded answers in their order: the same question (the last block) is asked twice and answered differently. */
function replayInOrder(exchanges: RecordedExchange[]): FetchFn {
  const left = [...exchanges];
  return (_url, init) => {
    const next = left.shift();
    expect(parsePreciseJson(typeof init.body === 'string' ? init.body : '')).toEqual(next?.request.body);
    return Promise.resolve(jsonResponse(next?.response.status ?? 500, next?.response.body));
  };
}

/** The token accounts in an answer, if it is one that lists them. */
function listedAccounts(body: unknown): { pubkey: string; lamports: number; amount: string }[] {
  const value = (body as { result: { value?: unknown } | null }).result?.value;
  if (!Array.isArray(value)) return [];
  return (value as ListedAccount[]).map(({ pubkey, account }) => ({
    pubkey,
    lamports: account.lamports,
    amount: account.data.parsed.info.tokenAmount.amount,
  }));
}

interface ListedAccount {
  pubkey: string;
  account: { lamports: number; data: { parsed: { info: { tokenAmount: { amount: string } } } } };
}

describe('the real network, recorded on 2027-01-01', () => {
  it('opens an account that is missing and closes the empty ones, leaving the other open', async () => {
    const recorded = readFileSync(resolve(import.meta.dirname, '../fixtures/solana-accounts.json'), 'utf8');
    const exchanges = parsePreciseJson(recorded) as RecordedExchange[];
    const clock = new ManualClock();
    const accounts = new SolanaTokenAccounts({
      id: 'solana-rpc',
      http: new HttpClient(new ProviderGate('solana-rpc', DEFAULT_GATE_POLICY, { clock }), {
        fetch: replayInOrder(exchanges),
        preciseIntegers: true,
      }),
      url: SOLANA_PUBLIC_RPC,
      clock,
    });
    const { rents, held, missing, opening, emptying } = await runAccountCases(accounts);
    expect(rents).toEqual({ least: 329_600n, token: 767_350n });
    expect(held).toBe(0n);
    expect(missing).toBe(754_475n);
    expect(opening).toMatchObject({ amount: 754_475n, fee: 5166n });
    expect(emptying.fee).toBe(5049n);
    const listed = exchanges.flatMap(({ response }) => listedAccounts(response.body));
    const closed = listed.filter(({ amount }) => amount === '0');
    expect(listed.length).toBeGreaterThan(closed.length);
    expect(closed.length).toBeGreaterThan(1);
    const recovered = closed.reduce((sum, { lamports }) => sum + BigInt(lamports), 0n);
    expect(emptying.amount).toBe(ACCOUNT_CASES.emptying.amount + recovered);
    const message = base64.decode(emptying.transaction);
    for (const { pubkey, amount } of listed) expect(has(message, pubkey)).toBe(amount === '0');
  });
});
