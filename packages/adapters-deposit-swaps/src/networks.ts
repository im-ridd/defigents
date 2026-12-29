import {
  assetId,
  chainId,
  evmChainId,
  nativeAssetId,
  normalizeTonAddress,
  parseAssetId,
  type AssetId,
  type ChainId,
} from '@defigents/core';
import type { RelayName } from './relay.ts';

/**
 * The networks whose coins the Swap page can offer (docs/piani/fase-swap-4.md): the ones where an address can be
 * checked before anything is sent. A coin on any other network is left out of the lists.
 */

const SOLANA = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const TRON = chainId('tron', '728126428');
const BITCOIN = chainId('bip122', '000000000019d6689c085ae165831e93');
const LITECOIN = chainId('bip122', '12a765e31ffd4059bada1e25190f6e98');
const DOGECOIN = chainId('bip122', '1a91e3dace36e2be3bf030a65679fe82');
const TON = chainId('ton', '-239');

interface OtherNetwork {
  readonly name: string;
  /** SLIP-44. */
  readonly coinType: number;
  /** How its tokens are written in an asset id. */
  readonly tokens?: string;
  /** Of its own coin, where no list gives one (CoinGecko's CDN). */
  readonly logo?: string;
}
const LOGOS = 'https://coin-images.coingecko.com/coins/images';
/** The networks that are not EVM. */
const OTHERS: ReadonlyMap<ChainId, OtherNetwork> = new Map<ChainId, OtherNetwork>([
  [BITCOIN, { name: 'Bitcoin', coinType: 0 }],
  [LITECOIN, { name: 'Litecoin', coinType: 2, logo: `${LOGOS}/2/large/litecoin.png` }],
  [DOGECOIN, { name: 'Dogecoin', coinType: 3, logo: `${LOGOS}/5/large/dogecoin.png` }],
  [SOLANA, { name: 'Solana', coinType: 501, tokens: 'token' }],
  [TRON, { name: 'Tron', coinType: 195, tokens: 'trc20' }],
  [TON, { name: 'TON', coinType: 607, tokens: 'jetton', logo: `${LOGOS}/17980/large/Gram_Circular_Badge.png` }],
]);

/** EVM networks whose own coin has a SLIP-44 number of its own; the others take Ethereum's, whose addresses they use. */
const EVM_COIN_TYPES: ReadonlyMap<number, number> = new Map([
  [25, 394],
  [56, 714],
  [100, 700],
  [137, 966],
  [146, 10_007],
  [999, 2457],
  [43_114, 9000],
  [80_094, 8008],
]);
const ETHEREUM_COIN_TYPE = 60;

/** The names we show, where the services use another one or none. */
const EVM_NAMES: ReadonlyMap<number, string> = new Map([
  [1, 'Ethereum'],
  [10, 'Optimism'],
  [56, 'BNB Chain'],
  [100, 'Gnosis'],
  [137, 'Polygon'],
  [143, 'Monad'],
  [196, 'X Layer'],
  [2741, 'Abstract'],
  [4663, 'Robinhood Chain'],
  [8453, 'Base'],
  [9745, 'Plasma'],
  [36_900, 'ADI Chain'],
  [42_161, 'Arbitrum'],
  [43_114, 'Avalanche'],
  [80_094, 'Berachain'],
  [534_352, 'Scroll'],
]);

const evmId = (chain: ChainId): number => Number(chain.slice('eip155:'.length));
const isEvm = (chain: ChainId): boolean => chain.startsWith('eip155:');

/** How a network is called on the page; `listed` is what the service calls it. */
export function networkName(chain: ChainId, listed?: string): string | undefined {
  return isEvm(chain) ? (EVM_NAMES.get(evmId(chain)) ?? listed) : OTHERS.get(chain)?.name;
}

export const ownCoinLogo = (chain: ChainId): string | null => OTHERS.get(chain)?.logo ?? null;

/** The id of a coin: a network's own one without a contract. Undefined for what we cannot write. */
export function coinOn(chain: ChainId, contract: string | null): AssetId | undefined {
  const other = OTHERS.get(chain);
  const evm = isEvm(chain);
  if (!evm && other === undefined) return undefined;
  if (contract === null) {
    return nativeAssetId(chain, other?.coinType ?? EVM_COIN_TYPES.get(evmId(chain)) ?? ETHEREUM_COIN_TYPE);
  }
  const namespace = evm ? 'erc20' : other?.tokens;
  const reference = chain === TON ? normalizeTonAddress(contract) : contract;
  if (namespace === undefined || reference === undefined) return undefined;
  try {
    return assetId(chain, namespace, reference);
  } catch {
    return undefined;
  }
}

/** NEAR Intents' names for the networks (`GET /v0/tokens`, 2026-12-29). Not Abstract: it refuses every address there. */
const NEAR_INTENTS_NETWORKS: ReadonlyMap<string, ChainId> = new Map([
  ['eth', evmChainId(1)],
  ['op', evmChainId(10)],
  ['bsc', evmChainId(56)],
  ['gnosis', evmChainId(100)],
  ['pol', evmChainId(137)],
  ['monad', evmChainId(143)],
  ['xlayer', evmChainId(196)],
  ['hood', evmChainId(4663)],
  ['base', evmChainId(8453)],
  ['plasma', evmChainId(9745)],
  ['adi', evmChainId(36_900)],
  ['arb', evmChainId(42_161)],
  ['avax', evmChainId(43_114)],
  ['bera', evmChainId(80_094)],
  ['scroll', evmChainId(534_352)],
  ['btc', BITCOIN],
  ['ltc', LITECOIN],
  ['doge', DOGECOIN],
  ['sol', SOLANA],
  ['tron', TRON],
  ['ton', TON],
]);
export const nearIntentsNetwork = (name: string): ChainId | undefined => NEAR_INTENTS_NETWORKS.get(name);

/** Relay numbers the EVM networks as everybody does, and the others its own way (`GET /chains`, 2026-12-29). */
const RELAY_OTHERS: ReadonlyMap<number, ChainId> = new Map([
  [792_703_809, SOLANA],
  [728_126_428, TRON],
  [8_253_038, BITCOIN],
  [224_235_520, TON],
]);
export const relayNetwork = (id: number, kind: string): ChainId | undefined =>
  kind === 'evm' ? evmChainId(id) : RELAY_OTHERS.get(id);

const EVM_OWN_COIN = '0x0000000000000000000000000000000000000000';

/** What Relay would call a token on a network it has, whether it lists it or not. */
export function relayNameOf(asset: AssetId): RelayName | undefined {
  const { chainId: chain, assetNamespace, assetReference } = parseAssetId(asset);
  if (isEvm(chain)) {
    return { chain: evmId(chain), currency: assetNamespace === 'slip44' ? EVM_OWN_COIN : assetReference };
  }
  const [id] = [...RELAY_OTHERS].find(([, known]) => known === chain) ?? [];
  // Our ids write a TON contract in a form of our own.
  if (id === undefined || assetNamespace === 'slip44' || chain === TON) return undefined;
  return { chain: id, currency: assetReference };
}
