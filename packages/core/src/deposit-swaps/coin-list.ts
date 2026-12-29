import type { AssetId } from '../ids/caip.ts';
import { SWAP_OWN_COINS } from './own-coins.ts';
import { DEPOSIT_SWAP_COINS, OFFERED_SWAP_COINS, type DepositSwapCoin } from './coins.ts';

/**
 * Every coin the services swap (docs/piani/fase-swap-4.md), read from their own lists. A coin is the same on two
 * services when its network and contract are: two different tokens may share a name.
 */

/** A coin as one service lists it. */
export interface ListedSwapCoin extends DepositSwapCoin {
  /** What that service calls it when a quote is asked. */
  readonly name: string;
  readonly logoUrl: string | null;
}

/** The public list of a service: the coins it can both take at a deposit address and deliver. */
export interface SwapCoinLister {
  readonly id: string;
  list(): Promise<readonly ListedSwapCoin[]>;
}

/** Who knows the logos of coins that a list gave without one. */
export interface SwapCoinLogos {
  logos(assets: readonly AssetId[]): Promise<ReadonlyMap<AssetId, string>>;
}

/** A coin of the Swap page. */
export interface SwapCoin extends DepositSwapCoin {
  readonly logoUrl: string | null;
  /** What each service calls it, or called it: a swap already open is followed by its name to the end. */
  readonly names: Readonly<Record<string, string>>;
  /** The services that list it now; with none it is no longer offered. */
  readonly offeredBy: readonly string[];
}

/** The lists read this time; a service that did not answer is not there. */
export interface SwapCoinLists {
  readonly provider: string;
  readonly coins: readonly ListedSwapCoin[];
}

export interface MergedSwapCoins {
  readonly coins: readonly SwapCoin[];
  /** Coins a service lists with other decimals than ours: left out there, or amounts would be shown wrong. */
  readonly conflicts: readonly { readonly provider: string; readonly asset: AssetId }[];
}

const BUILT_IN: readonly SwapCoin[] = OFFERED_SWAP_COINS.map((coin) => ({
  ...coin,
  logoUrl: null,
  names: {},
  offeredBy: [],
}));

/** The coins known so far, those of the code first: their symbol, decimals and network are ours to say. */
function startFrom(known: readonly SwapCoin[], answered: ReadonlySet<string>): Map<AssetId, SwapCoin> {
  const coins = new Map(BUILT_IN.map((coin) => [coin.asset, coin]));
  for (const saved of known) {
    const own = coins.get(saved.asset);
    const offeredBy = saved.offeredBy.filter((provider) => !answered.has(provider));
    const { logoUrl, names } = saved;
    coins.set(saved.asset, { ...(own ?? saved), logoUrl, names, offeredBy });
  }
  return coins;
}

/** The lists together with what was known: a service that did not answer keeps the coins it had. */
export function mergeSwapCoins(known: readonly SwapCoin[], lists: readonly SwapCoinLists[]): MergedSwapCoins {
  const coins = startFrom(known, new Set(lists.map(({ provider }) => provider)));
  const conflicts: { provider: string; asset: AssetId }[] = [];
  for (const { provider, coins: listed } of lists) {
    for (const { name, ...coin } of listed) {
      const now = coins.get(coin.asset) ?? { ...coin, names: {}, offeredBy: [] };
      if (now.decimals !== coin.decimals) {
        conflicts.push({ provider, asset: coin.asset });
      } else if (!now.offeredBy.includes(provider)) {
        coins.set(coin.asset, {
          ...now,
          logoUrl: now.logoUrl ?? coin.logoUrl,
          names: { ...now.names, [provider]: name },
          offeredBy: [...now.offeredBy, provider],
        });
      }
    }
  }
  return { coins: [...coins.values()], conflicts };
}

/**
 * The coins with the logos found for them; one still without takes the logo of the same symbol on another network
 * (USDC is USDC), and the page shows its letters when there is none.
 */
export function withLogos(coins: readonly SwapCoin[], found: ReadonlyMap<AssetId, string>): readonly SwapCoin[] {
  const known = coins.map((coin) => ({ ...coin, logoUrl: coin.logoUrl ?? found.get(coin.asset) ?? null }));
  const bySymbol = new Map(known.toReversed().flatMap((c) => (c.logoUrl === null ? [] : [[c.symbol, c.logoUrl]])));
  return known.map((coin) => ({ ...coin, logoUrl: coin.logoUrl ?? bySymbol.get(coin.symbol) ?? null }));
}

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** The coins people look for, in the order they show; the others follow by name. */
const FIRST: readonly string[] = [
  btc.asset,
  eth.asset,
  sol.asset,
  usdcEthereum.asset,
  'eip155:1/erc20:0xdac17f958d2ee523a2206206994597c13d831ec7',
  usdcSolana.asset,
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  'eip155:8453/slip44:60',
  'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  ethArbitrum.asset,
  usdcArbitrum.asset,
  'eip155:42161/erc20:0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9',
  'eip155:56/slip44:714',
  'eip155:56/erc20:0x55d398326f99059ff775485246999027b3197955',
  usdtTron.asset,
  'tron:728126428/slip44:195',
  ltc.asset,
  SWAP_OWN_COINS.doge,
  'eip155:137/slip44:966',
  'eip155:10/slip44:60',
  'eip155:43114/slip44:9000',
  SWAP_OWN_COINS.ton,
  SWAP_OWN_COINS.ada,
  SWAP_OWN_COINS.sui,
  SWAP_OWN_COINS.zec,
  SWAP_OWN_COINS.bch,
  SWAP_OWN_COINS.apt,
  SWAP_OWN_COINS.dash,
];
const PLACE: ReadonlyMap<string, number> = new Map(FIRST.map((asset, index) => [asset, index]));
const placeOf = ({ asset }: DepositSwapCoin): number => PLACE.get(asset) ?? FIRST.length;

/** The coins people look for first, then by symbol and network. */
export function bySwapPopularity(a: DepositSwapCoin, b: DepositSwapCoin): number {
  return (
    placeOf(a) - placeOf(b) ||
    a.symbol.localeCompare(b.symbol, 'en', { sensitivity: 'base' }) ||
    a.network.localeCompare(b.network, 'en')
  );
}

/** What the page can show: the coins of the code are always there, also before any list was read. */
export function swapCoinCatalogue(saved: readonly SwapCoin[]): readonly SwapCoin[] {
  const known = new Set(saved.map((coin) => coin.asset));
  return [...saved, ...BUILT_IN.filter((coin) => !known.has(coin.asset))].toSorted(bySwapPopularity);
}

const isBuiltIn = (asset: AssetId): boolean => BUILT_IN.some((coin) => coin.asset === asset);

/** Whether a new swap can use it. */
export const isOfferedSwapCoin = ({ asset, offeredBy }: SwapCoin): boolean => offeredBy.length > 0 || isBuiltIn(asset);
