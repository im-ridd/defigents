import { parseAssetId, type AssetId, type ChainId } from '../ids/caip.ts';
import { SWAP_OWN_COINS } from './own-coins.ts';
import { DEPOSIT_SWAP_COINS, OFFERED_SWAP_COINS, type DepositSwapCoin } from './coins.ts';
import { isSignedRoute, signedRoutesOn } from './providers.ts';

/**
 * Every coin the services swap (docs/piani/fase-swap-4.md), read from their own lists. A coin is the same on two
 * services when its network and contract are: two different tokens may share a name.
 */

/** A coin as one service lists it. */
export interface ListedSwapCoin extends DepositSwapCoin {
  /** What that service calls it when a quote is asked. */
  readonly name: string;
  readonly logoUrl: string | null;
  /** Whether it can be received from it now: a list may name coins that nobody swaps at the moment. */
  readonly delivers: boolean;
  /** Whether it takes it at a deposit address. Without, it only delivers it: what is sent there may be lost. */
  readonly takesDeposits: boolean;
  /** Whether it vouches for the token: anybody can make one with the name of another. */
  readonly verified: boolean;
}

/** The public list of a service: the coins it delivers, and which of them it takes at a deposit address. */
export interface SwapCoinLister {
  readonly id: string;
  /** `known` are the coins it had before: one found by searching is not in its list, and stays while it has it. */
  list(known: readonly AssetId[]): Promise<readonly ListedSwapCoin[]>;
}

/** A token found by searching, with what helps to tell it from the others of the same symbol. */
export interface FoundSwapCoin extends ListedSwapCoin {
  readonly fullName: string | null;
}

/** A service that swaps many more tokens than it lists. */
export interface SwapCoinFinder {
  readonly id: string;
  /** By name only the tokens it vouches for; by contract any. The most used come first. */
  find(text: string, chain: ChainId | null): Promise<readonly FoundSwapCoin[]>;
  /** One token as the service has it now; undefined when it does not swap it. */
  describe(asset: AssetId): Promise<ListedSwapCoin | undefined>;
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
  /** The services that deliver it now. */
  readonly offeredBy: readonly string[];
  /** The services that take it at a deposit address now: only there it can be sent. */
  readonly takenBy: readonly string[];
  /** Whether one of the services vouches for it. */
  readonly verified: boolean;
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
  takenBy: [],
  verified: true,
}));

/** The coins known so far, those of the code first: their symbol, decimals and network are ours to say. */
function startFrom(known: readonly SwapCoin[], answered: ReadonlySet<string>): Map<AssetId, SwapCoin> {
  const coins = new Map(BUILT_IN.map((coin) => [coin.asset, coin]));
  const silent = (providers: readonly string[]): string[] => providers.filter((id) => !answered.has(id));
  for (const saved of known) {
    const own = coins.get(saved.asset);
    const [offeredBy, takenBy] = [silent(saved.offeredBy), silent(saved.takenBy)];
    const { logoUrl, names } = saved;
    const verified = own !== undefined || (saved.verified && (offeredBy.length > 0 || takenBy.length > 0));
    coins.set(saved.asset, { ...(own ?? saved), logoUrl, names, offeredBy, takenBy, verified });
  }
  return coins;
}

/**
 * A coin once `provider` lists it too, `now` being what was known of it; undefined when the service counts it with
 * other decimals.
 */
export function withListing(
  now: SwapCoin | undefined,
  provider: string,
  { name, delivers, takesDeposits, ...listed }: ListedSwapCoin,
): SwapCoin | undefined {
  const coin = now ?? { ...listed, names: {}, offeredBy: [], takenBy: [] };
  if (coin.decimals !== listed.decimals) return undefined;
  const also = (providers: readonly string[], now: boolean): readonly string[] => {
    const others = providers.filter((id) => id !== provider);
    return now ? [...others, provider] : others;
  };
  return {
    ...coin,
    logoUrl: coin.logoUrl ?? listed.logoUrl,
    names: { ...coin.names, [provider]: name },
    offeredBy: also(coin.offeredBy, delivers),
    takenBy: also(coin.takenBy, takesDeposits),
    verified: coin.verified || listed.verified,
  };
}

/** The lists together with what was known: a service that did not answer keeps the coins it had. */
export function mergeSwapCoins(known: readonly SwapCoin[], lists: readonly SwapCoinLists[]): MergedSwapCoins {
  const coins = startFrom(known, new Set(lists.map(({ provider }) => provider)));
  const conflicts: { provider: string; asset: AssetId }[] = [];
  for (const { provider, coins: listed } of lists) {
    for (const coin of listed) {
      const merged = withListing(coins.get(coin.asset), provider, coin);
      if (merged === undefined) conflicts.push({ provider, asset: coin.asset });
      else coins.set(coin.asset, merged);
    }
  }
  return { coins: [...coins.values()], conflicts };
}

/**
 * The coins with the logos found for them; one still without takes the logo of the same symbol on another network
 * (USDC is USDC), and the page shows its letters when there is none. A token nobody vouches for never gets one: it
 * would look like the token it takes the name of.
 */
export function withLogos(coins: readonly SwapCoin[], found: ReadonlyMap<AssetId, string>): readonly SwapCoin[] {
  const known = coins.map((coin) => ({
    ...coin,
    logoUrl: coin.verified ? (coin.logoUrl ?? found.get(coin.asset) ?? null) : null,
  }));
  const bySymbol = new Map(known.toReversed().flatMap((c) => (c.logoUrl === null ? [] : [[c.symbol, c.logoUrl]])));
  return known.map((coin) =>
    coin.verified ? { ...coin, logoUrl: coin.logoUrl ?? bySymbol.get(coin.symbol) ?? null } : coin,
  );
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
  SWAP_OWN_COINS.xrp,
  SWAP_OWN_COINS.ton,
  SWAP_OWN_COINS.ada,
  SWAP_OWN_COINS.sui,
  SWAP_OWN_COINS.zec,
  SWAP_OWN_COINS.bch,
  SWAP_OWN_COINS.apt,
  SWAP_OWN_COINS.dash,
  SWAP_OWN_COINS.near,
  SWAP_OWN_COINS.strk,
  SWAP_OWN_COINS.xlm,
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

/** Has every coin of the code: they can be used before its list was ever read. */
const FROM_THE_START: readonly string[] = ['near-intents'];

/** What the page can show: the coins of the code are always there, also before any list was read. */
export function swapCoinCatalogue(saved: readonly SwapCoin[]): readonly SwapCoin[] {
  const known = new Set(saved.map((coin) => coin.asset));
  const unread = BUILT_IN.filter((coin) => !known.has(coin.asset));
  return [
    ...saved,
    ...unread.map((coin) => ({ ...coin, offeredBy: FROM_THE_START, takenBy: FROM_THE_START })),
  ].toSorted(bySwapPopularity);
}

/** Whether a new swap can use it, at least to receive it. */
export const isOfferedSwapCoin = ({ offeredBy }: Pick<SwapCoin, 'offeredBy'>): boolean => offeredBy.length > 0;

/** Whether one service takes the first coin and delivers the second: no swap goes through two of them. */
export const canSwapCoins = (sell: Pick<SwapCoin, 'takenBy'>, buy: Pick<SwapCoin, 'offeredBy'>): boolean =>
  sell.takenBy.some((provider) => buy.offeredBy.includes(provider));

const OWN = 'own:';

/** Whether that very service or route swaps the first for the second: at an address of another, a coin may be lost. */
export function canSwapThrough(
  provider: string,
  sell: Pick<SwapCoin, 'takenBy'>,
  buy: Pick<SwapCoin, 'offeredBy'>,
): boolean {
  const both = sell.takenBy.filter((id) => buy.offeredBy.includes(id));
  return isSignedRoute(provider) ? both.some((id) => id.startsWith(OWN)) : both.includes(provider);
}

/** What arrives of them is a unit or two short of what was sent: every deposit would look incomplete, and go back. */
const ARRIVES_SHORT: ReadonlySet<string> = new Set(['eip155:1/erc20:0xae7ab96520de3a18e5e111b5eaab095312d7fe84']);

/**
 * A coin with our own way beside the services (ADR 0063): an address of ours takes any coin of its network that somebody
 * vouches for and swaps today, for any other of the same network. `off` are the routes turned off.
 */
export function withOwnSwaps(coin: SwapCoin, off: readonly string[]): SwapCoin {
  const { chainId } = parseAssetId(coin.asset);
  const routed = signedRoutesOn(chainId).some((provider) => !off.includes(provider));
  if (!routed || !coin.verified || !isOfferedSwapCoin(coin) || ARRIVES_SHORT.has(coin.asset)) return coin;
  // One for each network: two coins of ours on different networks have none in common.
  const here = OWN + chainId;
  return { ...coin, offeredBy: [...coin.offeredBy, here], takenBy: [...coin.takenBy, here] };
}
