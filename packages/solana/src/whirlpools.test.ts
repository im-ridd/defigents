import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock } from '@defigents/providers/testing';
import { base58 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { nftPositionAddress, SolanaAccounts } from './accounts.ts';
import { TOKEN_PROGRAMS } from './chain.ts';
import { amountsAt, sqrtPriceAtTick } from './concentrated-liquidity.ts';
import { programAddress } from './program.ts';
import { testNode } from './test-node.ts';
import { PUBLIC_SOLANA_WALLET as OWNER } from './test-wallet.ts';
import { WHIRLPOOL_PROGRAM, whirlpoolPositions } from './whirlpools.ts';

// The accounts are written here byte by byte; recorded ones, checked against Orca's own library,
// are in the tests of the adapter (adapters-portfolio).

const POOL = '8Fwq7joodrMNkQLMqzLqCkUCHNvUPXFV3ctENSdew5Wj';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const REWARD = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';
const NFT = `${'1'.repeat(31)}2`;

/** What a unit of liquidity earns is written with 64 fractional bits. */
const PER_UNIT = 1n << 64n;
const LIQUIDITY = 10n ** 12n;
const SPACING = 8;
const TICK = 100;
/** The ends are in two arrays of 88 ticks: from -704 the lower one, from 704 the upper one. */
const RANGE = { lower: -16, upper: 720 };

type Field = readonly [at: number, value: bigint | string, bytes?: number];

/** An account with little-endian numbers (16 bytes, if not said) and addresses written in it. */
function account(size: number, fields: readonly Field[]): Uint8Array {
  const data = new Uint8Array(size);
  for (const [at, value, bytes = 16] of fields) {
    if (typeof value === 'string') data.set(base58.decode(value), at);
    else for (let i = 0; i < bytes; i++) data[at + i] = Number(BigInt.asUintN(8, value >> BigInt(8 * i)));
  }
  return data;
}

const positionAccount = (liquidity: bigint, owed: bigint): Uint8Array =>
  account(216, [
    [8, POOL],
    [72, liquidity],
    [88, BigInt(RANGE.lower), 4],
    [92, BigInt(RANGE.upper), 4],
    // Token A, B and the first reward: what a unit had earned at the last look, what is already owed.
    [96, 3n * PER_UNIT],
    [112, owed, 8],
    [120, 4n * PER_UNIT],
    [144, 0n],
    [160, owed, 8],
  ]);

const poolAccount = (tick: number): Uint8Array =>
  account(653, [
    [41, BigInt(SPACING), 2],
    [65, sqrtPriceAtTick(tick)],
    [81, BigInt(tick), 4],
    [101, SOL_MINT],
    [165, 10n * PER_UNIT],
    [181, USDC],
    [245, 4n * PER_UNIT],
    [269, REWARD],
    [381, 2n * PER_UNIT],
  ]);

/** Ticks in use, by their place in the array: what was earned beyond them of A, B and the reward. */
type Ticks = ReadonlyMap<number, readonly [bigint, bigint, bigint]>;
const LOWER: Ticks = new Map([
  [3, [99n, 99n, 99n]],
  [86, [1n, 0n, 1n]],
]);
const UPPER: Ticks = new Map([[2, [2n, 0n, 0n]]]);

const tickFields = (at: number, beyond: readonly bigint[]): Field[] => [
  [at, 1n, 1],
  ...beyond.map((units, i): Field => [at + 33 + 16 * i, units * PER_UNIT]),
];

/** The first format: every tick takes its space. */
const fixedArray = (ticks: Ticks): Uint8Array => {
  const data = account(
    9988,
    [...ticks].flatMap(([index, beyond]) => tickFields(12 + 113 * index, beyond)),
  );
  data.set([69, 97, 189, 190, 110, 7, 66, 187]);
  return data;
};

/** The second one: a byte for each tick, and 112 more only for the ones in use. */
const dynamicArray = (ticks: Ticks): Uint8Array => {
  const bitmap = [...ticks.keys()].reduce((bits, index) => bits | (1n << BigInt(index)), 0n);
  const data = account(60 + 88 + 112 * ticks.size, [
    [44, bitmap],
    ...[...ticks].flatMap(([index, beyond], before) => tickFields(60 + index + 112 * before, beyond)),
  ]);
  data.set([17, 216, 246, 142, 225, 199, 218, 56]);
  return data;
};

const arrayAddress = (start: number): string => {
  const text = new TextEncoder();
  return programAddress(
    [text.encode('tick_array'), base58.decode(POOL), text.encode(String(start))],
    WHIRLPOOL_PROGRAM,
  );
};

const mint = (decimals: number) => ({ owner: TOKEN_PROGRAMS[0], data: account(82, [[44, BigInt(decimals), 1]]) });
const ofOrca = (data: Uint8Array) => ({ owner: WHIRLPOOL_PROGRAM, data });

/** The chain with one position, and what replaces or removes some of its accounts. */
function read(changes: Readonly<Record<string, Uint8Array | undefined>> = {}) {
  const accounts = new Map([
    [nftPositionAddress(NFT, WHIRLPOOL_PROGRAM), ofOrca(positionAccount(LIQUIDITY, 5n))],
    [POOL, ofOrca(poolAccount(TICK))],
    [arrayAddress(-704), ofOrca(fixedArray(LOWER))],
    [arrayAddress(704), ofOrca(fixedArray(UPPER))],
    [SOL_MINT, mint(9)],
    [USDC, mint(6)],
    [REWARD, mint(6)],
  ]);
  for (const [address, data] of Object.entries(changes)) {
    if (data) accounts.set(address, ofOrca(data));
    else accounts.delete(address);
  }
  const { fetch } = testNode({ tokens: [{ mint: NFT, amount: '1', decimals: 0 }], accounts });
  const clock = new ManualClock();
  const gate = new ProviderGate('solana', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock });
  const http = new HttpClient(gate, { fetch, preciseIntegers: true });
  return whirlpoolPositions(new SolanaAccounts({ http, url: 'https://node', clock }), OWNER);
}

describe('whirlpoolPositions', () => {
  it.each([
    ['fixed', {}],
    ['dynamic', { [arrayAddress(-704)]: dynamicArray(LOWER), [arrayAddress(704)]: dynamicArray(UPPER) }],
  ])('reads what a position holds and can collect, with %s tick arrays', async (_name, changes) => {
    const { a, b } = amountsAt(LIQUIDITY, sqrtPriceAtTick(TICK), RANGE);
    expect(await read(changes)).toEqual([
      {
        mint: NFT,
        pool: POOL,
        inRange: true,
        holds: [
          { mint: SOL_MINT, amount: { raw: a, decimals: 9 } },
          { mint: USDC, amount: { raw: b, decimals: 6 } },
        ],
        unclaimed: [
          // 10 earned in all, 1 and 2 of them beyond the ends, 3 already counted: 4 a unit, and 5 owed.
          { mint: SOL_MINT, amount: { raw: 4n * LIQUIDITY + 5n, decimals: 9 } },
          // Nothing of token B; of the reward 2 in all, 1 beyond the lower end.
          { mint: REWARD, amount: { raw: LIQUIDITY + 5n, decimals: 6 } },
        ],
      },
    ]);
  });

  it('says when the price has left the range, with only one token left', async () => {
    const [position] = await read({ [POOL]: poolAccount(RANGE.upper) });
    expect(position?.inRange).toBe(false);
    expect(position?.holds.map((h) => h.amount.raw > 0n)).toEqual([false, true]);
  });

  it('shows what is left to collect of a position already emptied, whose ticks no longer matter', async () => {
    const [position] = await read({
      [nftPositionAddress(NFT, WHIRLPOOL_PROGRAM)]: positionAccount(0n, 5n),
      [arrayAddress(-704)]: undefined,
      [arrayAddress(704)]: undefined,
    });
    expect(position?.holds.map((h) => h.amount.raw)).toEqual([0n, 0n]);
    expect(position?.unclaimed.map((u) => [u.mint, u.amount.raw])).toEqual([
      [SOL_MINT, 5n],
      [REWARD, 5n],
    ]);
  });

  it('leaves out a position with nothing in it', async () => {
    expect(await read({ [nftPositionAddress(NFT, WHIRLPOOL_PROGRAM)]: positionAccount(0n, 0n) })).toEqual([]);
  });

  it.each([
    ['the pool', { [POOL]: undefined }],
    ['an end of the range', { [arrayAddress(704)]: undefined }],
    ['a tick the position needs', { [arrayAddress(704)]: fixedArray(new Map()) }],
    ['a tick array it knows', { [arrayAddress(704)]: new Uint8Array(9988) }],
  ])('fails, and does not show wrong figures, without %s', async (_name, changes) => {
    await expect(read(changes)).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});
