import { amount, isZero, type Amount } from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { base58 } from '@scure/base';
import { ACCOUNTS_PER_CALL, type SolanaAccounts } from './accounts.ts';
import { amountsAt, collectable, growthInside, isInRange, type TickRange } from './concentrated-liquidity.ts';
import { accountDiscriminator, programAddress } from './program.ts';

/** Orca's concentrated liquidity program. */
export const WHIRLPOOL_PROGRAM = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc';

export interface PoolToken {
  readonly mint: string;
  readonly amount: Amount;
}

/** A position in a Whirlpool, as the program would pay it out now. */
export interface WhirlpoolPosition {
  /** The NFT that holds it. */
  readonly mint: string;
  readonly pool: string;
  /** Out of its price range a position earns no fees. */
  readonly inRange: boolean;
  /** Token A and token B of the pool. */
  readonly holds: readonly [PoolToken, PoolToken];
  /** Fees and rewards not collected yet, without the empty ones. */
  readonly unclaimed: readonly PoolToken[];
}

/** Little-endian fields of an account. */
class Fields {
  readonly #data: Uint8Array;
  readonly #view: DataView;

  constructor(data: Uint8Array) {
    this.#data = data;
    this.#view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  u16(at: number): number {
    return this.#view.getUint16(at, true);
  }

  i32(at: number): number {
    return this.#view.getInt32(at, true);
  }

  u64(at: number): bigint {
    return this.#view.getBigUint64(at, true);
  }

  u128(at: number): bigint {
    return this.u64(at) + (this.u64(at + 8) << 64n);
  }

  key(at: number): string {
    return base58.encode(this.#data.subarray(at, at + 32));
  }
}

/** Two fees (tokens A and B) and three rewards: all of them counted per unit of liquidity. */
const REWARDS = [0, 1, 2] as const;
/** The mint of a reward the pool does not have. */
const NO_REWARD = '11111111111111111111111111111111';

interface Earned {
  /** What a unit of liquidity had earned when the program last looked at the position. */
  readonly since: bigint;
  readonly owed: bigint;
}

interface PositionAccount {
  readonly mint: string;
  readonly pool: string;
  readonly liquidity: bigint;
  readonly range: TickRange;
  readonly earned: readonly Earned[];
}

function decodePosition(mint: string, data: Uint8Array): PositionAccount {
  const f = new Fields(data);
  const earned = (at: number): Earned => ({ since: f.u128(at), owed: f.u64(at + 16) });
  return {
    mint,
    pool: f.key(8),
    liquidity: f.u128(72),
    range: { lower: f.i32(88), upper: f.i32(92) },
    earned: [earned(96), earned(120), ...REWARDS.map((i) => earned(144 + 24 * i))],
  };
}

interface PoolAccount {
  readonly tickSpacing: number;
  readonly sqrtPrice: bigint;
  readonly tick: number;
  /** Tokens A and B, then the rewards, with what a unit of liquidity has earned of each. */
  readonly earns: readonly { readonly mint: string; readonly global: bigint }[];
}

function decodePool(data: Uint8Array): PoolAccount {
  const f = new Fields(data);
  return {
    tickSpacing: f.u16(41),
    sqrtPrice: f.u128(65),
    tick: f.i32(81),
    earns: [
      { mint: f.key(101), global: f.u128(165) },
      { mint: f.key(181), global: f.u128(245) },
      ...REWARDS.map((i) => ({ mint: f.key(269 + 128 * i), global: f.u128(269 + 112 + 128 * i) })),
    ],
  };
}

const TICKS_PER_ARRAY = 88;
/** Ticks one after the other, all of the same size. */
const FIXED_ARRAY = { kind: accountDiscriminator('TickArray'), ticksAt: 12, tickBytes: 113 };
/** Only the ticks in use take space: a bitmap says which. */
const DYNAMIC_ARRAY = { kind: accountDiscriminator('DynamicTickArray'), bitmapAt: 44, ticksAt: 60, usedBytes: 112 };

/** First tick of the array of a tick: arrays start at multiples of their width. */
const arrayStart = (tick: number, spacing: number): number => {
  const width = TICKS_PER_ARRAY * spacing;
  return Math.floor(tick / width) * width;
};

function tickArrayAddress(pool: string, tick: number, spacing: number): string {
  const text = new TextEncoder();
  const start = text.encode(String(arrayStart(tick, spacing)));
  return programAddress([text.encode('tick_array'), base58.decode(pool), start], WHIRLPOOL_PROGRAM);
}

const startsWith = (data: Uint8Array, kind: Uint8Array): boolean => kind.every((byte, i) => data[i] === byte);

function tickOffset(data: Uint8Array, index: number): number | undefined {
  if (startsWith(data, FIXED_ARRAY.kind)) return FIXED_ARRAY.ticksAt + FIXED_ARRAY.tickBytes * index;
  if (!startsWith(data, DYNAMIC_ARRAY.kind)) return undefined;
  const before = BigInt.asUintN(index, new Fields(data).u128(DYNAMIC_ARRAY.bitmapAt));
  const used = before.toString(2).replaceAll('0', '').length;
  return DYNAMIC_ARRAY.ticksAt + index + DYNAMIC_ARRAY.usedBytes * used;
}

/** What was earned beyond a tick, in the order of the pool's `earns`; undefined for a tick not in use. */
function beyondTick(data: Uint8Array | undefined, tick: number, spacing: number): bigint[] | undefined {
  if (data === undefined) return undefined;
  const at = tickOffset(data, (tick - arrayStart(tick, spacing)) / spacing);
  if (at === undefined || data[at] !== 1) return undefined;
  const f = new Fields(data);
  return [0, 1, ...REWARDS.map((i) => 2 + i)].map((i) => f.u128(at + 33 + 16 * i));
}

/** The pool and the two ends of a position's range, read together: at another moment they would not match. */
interface PositionState {
  readonly position: PositionAccount;
  readonly pool: PoolAccount;
  readonly lower: Uint8Array | undefined;
  readonly upper: Uint8Array | undefined;
}

/** Units of each thing a position earns, in the order of the pool's `earns`; undefined without its ticks. */
function earnings({ position, pool, lower, upper }: PositionState): bigint[] | undefined {
  const { range, liquidity } = position;
  if (liquidity === 0n) return position.earned.map((e) => e.owed);
  const beyondLower = beyondTick(lower, range.lower, pool.tickSpacing);
  const beyondUpper = beyondTick(upper, range.upper, pool.tickSpacing);
  if (beyondLower === undefined || beyondUpper === undefined) return undefined;
  return pool.earns.map(({ global }, i) => {
    const growth = { global, beyondLower: beyondLower[i] ?? 0n, beyondUpper: beyondUpper[i] ?? 0n };
    const { since, owed } = position.earned[i] ?? { since: 0n, owed: 0n };
    return collectable(liquidity, growthInside(pool.tick, range, growth), since, owed);
  });
}

const inUse = (position: PositionAccount): boolean =>
  position.liquidity > 0n || position.earned.some((e) => e.owed > 0n);

const STATE_ACCOUNTS = 3;

async function positionStates(
  accounts: SolanaAccounts,
  positions: readonly PositionAccount[],
): Promise<PositionState[]> {
  const pools = [...new Set(positions.map((p) => p.pool))];
  const spacing = new Map(
    (await accounts.read(WHIRLPOOL_PROGRAM, pools)).map((data, i) => [pools[i], data && decodePool(data).tickSpacing]),
  );
  const out: PositionState[] = [];
  const perCall = Math.floor(ACCOUNTS_PER_CALL / STATE_ACCOUNTS);
  for (let i = 0; i < positions.length; i += perCall) {
    const group = positions.slice(i, i + perCall);
    const addresses = group.flatMap(({ pool, range }) => {
      const step = spacing.get(pool) ?? 1;
      return [pool, tickArrayAddress(pool, range.lower, step), tickArrayAddress(pool, range.upper, step)];
    });
    const read = await accounts.read(WHIRLPOOL_PROGRAM, addresses);
    for (const [k, position] of group.entries()) {
      const [pool, lower, upper] = read.slice(k * STATE_ACCOUNTS, (k + 1) * STATE_ACCOUNTS);
      if (pool === undefined) throw new ProviderError(accounts.service, 'invalid-response', 'whirlpool missing');
      out.push({ position, pool: decodePool(pool), lower, upper });
    }
  }
  return out;
}

/**
 * The Orca positions of a wallet, read from the chain (ADR 0046): Orca has no API for them. What
 * each one holds comes from its liquidity, its range and the pool's price; its fees from the
 * pool's counters. Rewards are as of the last operation in the pool.
 */
export async function whirlpoolPositions(accounts: SolanaAccounts, owner: string): Promise<WhirlpoolPosition[]> {
  const found = await accounts.nftPositions(owner, WHIRLPOOL_PROGRAM);
  const positions = found.map((nft) => decodePosition(nft.mint, nft.data)).filter(inUse);
  if (positions.length === 0) return [];
  const states = await positionStates(accounts, positions);
  const mints = new Set(states.flatMap((s) => s.pool.earns.map((e) => e.mint)).filter((mint) => mint !== NO_REWARD));
  const decimals = await accounts.decimals([...mints]);
  return states.map((state) => {
    const { position, pool } = state;
    const units = earnings(state);
    const [a, b] = pool.earns;
    if (units === undefined || a === undefined || b === undefined) {
      throw new ProviderError(accounts.service, 'invalid-response', 'whirlpool ticks');
    }
    const token = (mint: string, raw: bigint): PoolToken => ({ mint, amount: amount(raw, decimals.get(mint) ?? 0) });
    const held = amountsAt(position.liquidity, pool.sqrtPrice, position.range);
    return {
      mint: position.mint,
      pool: position.pool,
      inRange: isInRange(pool.tick, position.range),
      holds: [token(a.mint, held.a), token(b.mint, held.b)],
      unclaimed: pool.earns.map(({ mint }, i) => token(mint, units[i] ?? 0n)).filter((t) => !isZero(t.amount)),
    };
  });
}
