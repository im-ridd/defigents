import { DepositSwapRefusedError, type AssetId } from '@defigents/core';
import { coinOn, thorchainNetwork, type ThorchainNetwork } from './networks.ts';

/**
 * The coins of THORChain the Swap page can use (ADR 0068). Written down here and not read from its pools, which leave
 * out the decimals of most tokens: an amount counted with the wrong ones would be another amount.
 */

export interface ThorchainCoin {
  readonly asset: AssetId;
  /** What THORChain calls it: "TRON.TRX", "ETH.USDC-0XA0B8…". */
  readonly name: string;
  readonly network: ThorchainNetwork;
  readonly symbol: string;
  readonly decimals: number;
  /** The network's own coin. */
  readonly isOwn: boolean;
  /** Whether it can be sent without a message in the deposit: only own coins can. */
  readonly isTaken: boolean;
}

/** All its amounts have these decimals, whatever the coin has. */
export const THORCHAIN_DECIMALS = 8;
/** Figures at the end of an amount that tell whose deposit it is. */
export const REFERENCE_DIGITS = 5;

/**
 * SOL has nine decimals. THORChain cuts an amount to eight before it reads the last figures, and its own registration
 * service does not (2027-01-02): where the two read another swap in the same amount, nothing is sent.
 */
const READ_IN_TWO_WAYS: readonly ThorchainNetwork[] = ['SOL'];

type Listed = readonly [network: ThorchainNetwork, symbol: string, decimals: number, contract?: string];
const LISTED: readonly Listed[] = [
  ['BTC', 'BTC', 8],
  ['ETH', 'ETH', 18],
  ['SOL', 'SOL', 9],
  ['LTC', 'LTC', 8],
  ['TRON', 'TRX', 6],
  ['DOGE', 'DOGE', 8],
  ['BCH', 'BCH', 8],
  ['XRP', 'XRP', 6],
  ['ZEC', 'ZEC', 8],
  ['BSC', 'BNB', 18],
  ['AVAX', 'AVAX', 18],
  ['BASE', 'ETH', 18],
  ['ETH', 'USDC', 6, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
  ['ETH', 'USDT', 6, '0xdac17f958d2ee523a2206206994597c13d831ec7'],
  ['ETH', 'WBTC', 8, '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599'],
  ['ETH', 'DAI', 18, '0x6b175474e89094c44da98b954eedeac495271d0f'],
  ['BASE', 'USDC', 6, '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
  ['BSC', 'USDT', 18, '0x55d398326f99059ff775485246999027b3197955'],
  ['BSC', 'USDC', 18, '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'],
  ['AVAX', 'USDC', 6, '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'],
  ['AVAX', 'USDT', 6, '0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7'],
  ['TRON', 'USDT', 6, 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'],
];

export const THORCHAIN_COINS: ReadonlyMap<AssetId, ThorchainCoin> = new Map(
  LISTED.flatMap(([network, symbol, decimals, contract]) => {
    const asset = coinOn(thorchainNetwork(network), contract ?? null);
    if (asset === undefined) return [];
    const own = `${network}.${symbol}`;
    const name = contract === undefined ? own : `${own}-${contract.toUpperCase()}`;
    const isOwn = contract === undefined;
    const isTaken = isOwn && !READ_IN_TWO_WAYS.includes(network);
    return [[asset, { asset, name, network, symbol, decimals, isOwn, isTaken }] as const];
  }),
);

/** The coins that can be sent to it, and the ones it can deliver. */
export const thorchainSells = (asset: AssetId): boolean => THORCHAIN_COINS.get(asset)?.isTaken === true;

export function thorchainPair(sell: AssetId, buy: AssetId): { sell: ThorchainCoin; buy: ThorchainCoin } {
  const [from, to] = [THORCHAIN_COINS.get(sell), THORCHAIN_COINS.get(buy)];
  if (from?.isTaken !== true || to === undefined) {
    throw new DepositSwapRefusedError('unsupported', 'THORChain does not swap this pair here');
  }
  return { sell: from, buy: to };
}

const tenTo = (places: number): bigint => 10n ** BigInt(places);

/** Base units of a coin in THORChain's; what it cannot tell is dropped. */
export function toThorchain(units: bigint, decimals: number): bigint {
  const places = THORCHAIN_DECIMALS - decimals;
  return places >= 0 ? units * tenTo(places) : units / tenTo(-places);
}

/** The other way round, never rounded up. */
export function fromThorchain(amount: bigint, decimals: number): bigint {
  const places = decimals - THORCHAIN_DECIMALS;
  return places >= 0 ? amount * tenTo(places) : amount / tenTo(-places);
}

/** An amount of THORChain's in coins, with every figure the coin has: the last ones are its reference. */
export function inWholeCoins({ decimals }: Pick<ThorchainCoin, 'decimals'>, amount: bigint): string {
  const figures = amount.toString().padStart(THORCHAIN_DECIMALS + 1, '0');
  const fraction = figures.slice(-THORCHAIN_DECIMALS).slice(0, decimals);
  return `${figures.slice(0, -THORCHAIN_DECIMALS)}.${fraction}`;
}

/** What the last figure of a coin is worth, in THORChain's units: a coin with fewer decimals ends earlier. */
const lastFigure = (decimals: number): bigint => tenTo(Math.max(0, THORCHAIN_DECIMALS - decimals));

/** Between two amounts that end with the same reference: the most an amount can go down to end with one. */
export const referenceStep = ({ decimals }: Pick<ThorchainCoin, 'decimals'>): bigint =>
  tenTo(REFERENCE_DIGITS) * lastFigure(decimals);

/** The largest amount up to `most` that ends with the reference; undefined when there is none. */
export function amountWithReference(coin: ThorchainCoin, most: bigint, reference: string): bigint | undefined {
  const step = referenceStep(coin);
  const end = BigInt(reference) * lastFigure(coin.decimals);
  if (most < end) return undefined;
  const exact = most - ((most - end) % step);
  return exact > 0n ? exact : undefined;
}
