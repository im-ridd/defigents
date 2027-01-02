import {
  assetId,
  DEPOSIT_SWAP_COINS,
  evmChainId,
  nativeAssetId,
  normalizeTonAddress,
  parseAssetId,
  SWAP_OWN_COINS,
  type AssetId,
  type ChainId,
} from '@defigents/core';
import type { RelayName } from './relay.ts';

/**
 * The networks whose coins the Swap page can offer (docs/piani/fase-swap-4.md): the ones where an address can be
 * checked before anything is sent. A coin on any other network is left out of the lists.
 */

const chainOf = (asset: AssetId): ChainId => parseAssetId(asset).chainId;
const { btc, ltc, sol, usdtTron } = DEPOSIT_SWAP_COINS;
const { doge, bch, dash, zec, ton, sui, apt, ada, near, strk, xrp, xlm } = SWAP_OWN_COINS;
const [BITCOIN, LITECOIN, SOLANA, TRON] = [btc.asset, ltc.asset, sol.asset, usdtTron.asset].map(chainOf) as [
  ChainId,
  ChainId,
  ChainId,
  ChainId,
];
const TON = chainOf(ton);

interface OtherNetwork {
  readonly name: string;
  readonly coin: AssetId;
  /** How its tokens are written in an asset id; without, only its own coin is known. */
  readonly tokens?: string;
  /** Of its own coin, where no list gives one (CoinGecko's CDN). */
  readonly logo?: string;
}
const LOGOS = 'https://coin-images.coingecko.com/coins/images';
/** The networks that are not EVM. */
const OTHERS: ReadonlyMap<ChainId, OtherNetwork> = new Map<ChainId, OtherNetwork>([
  [BITCOIN, { name: 'Bitcoin', coin: btc.asset }],
  [LITECOIN, { name: 'Litecoin', coin: ltc.asset, logo: `${LOGOS}/2/large/litecoin.png` }],
  [chainOf(doge), { name: 'Dogecoin', coin: doge, logo: `${LOGOS}/5/large/dogecoin.png` }],
  [chainOf(bch), { name: 'Bitcoin Cash', coin: bch, logo: `${LOGOS}/780/large/bitcoin-cash-circle.png` }],
  [chainOf(dash), { name: 'Dash', coin: dash, logo: `${LOGOS}/19/large/dash-logo.png` }],
  [chainOf(zec), { name: 'Zcash', coin: zec, logo: `${LOGOS}/486/large/circle-zcash-color.png` }],
  [SOLANA, { name: 'Solana', coin: sol.asset, tokens: 'token' }],
  [TRON, { name: 'Tron', coin: nativeAssetId(TRON, 195), tokens: 'trc20' }],
  [TON, { name: 'TON', coin: ton, tokens: 'jetton', logo: `${LOGOS}/17980/large/Gram_Circular_Badge.png` }],
  [chainOf(sui), { name: 'Sui', coin: sui, tokens: 'token', logo: `${LOGOS}/26375/large/sui-ocean-square.png` }],
  [chainOf(apt), { name: 'Aptos', coin: apt, tokens: 'token', logo: `${LOGOS}/26455/large/aptos_round.png` }],
  [chainOf(ada), { name: 'Cardano', coin: ada, logo: `${LOGOS}/975/large/cardano.png` }],
  [chainOf(near), { name: 'NEAR', coin: near, tokens: 'nep141', logo: `${LOGOS}/10365/large/near.jpg` }],
  [chainOf(strk), { name: 'Starknet', coin: strk, tokens: 'erc20', logo: `${LOGOS}/26433/large/starknet.png` }],
  [chainOf(xrp), { name: 'XRP Ledger', coin: xrp, logo: `${LOGOS}/44/large/xrp-symbol-white-128.png` }],
  [chainOf(xlm), { name: 'Stellar', coin: xlm, tokens: 'asset', logo: `${LOGOS}/100/large/fmpFRHHQ_400x400.jpg` }],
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
    return other?.coin ?? nativeAssetId(chain, EVM_COIN_TYPES.get(evmId(chain)) ?? ETHEREUM_COIN_TYPE);
  }
  const namespace = evm ? 'erc20' : other?.tokens;
  // A coin of Sui is named with colons, which an asset id cannot hold.
  const reference = chain === TON ? normalizeTonAddress(contract) : contract.replaceAll(':', '%3A');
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
  ['doge', chainOf(doge)],
  ['bch', chainOf(bch)],
  ['dash', chainOf(dash)],
  ['zec', chainOf(zec)],
  ['sol', SOLANA],
  ['tron', TRON],
  ['ton', TON],
  ['sui', chainOf(sui)],
  ['aptos', chainOf(apt)],
  ['cardano', chainOf(ada)],
  ['near', chainOf(near)],
  ['starknet', chainOf(strk)],
  ['xrp', chainOf(xrp)],
  ['stellar', chainOf(xlm)],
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

/** THORChain's names for the networks (`GET /inbound_addresses`, 2027-01-02). Not Cosmos Hub: the page does not have it. */
const THORCHAIN_NETWORKS = {
  BTC: BITCOIN,
  LTC: LITECOIN,
  DOGE: chainOf(doge),
  BCH: chainOf(bch),
  ZEC: chainOf(zec),
  SOL: SOLANA,
  TRON,
  XRP: chainOf(xrp),
  ETH: evmChainId(1),
  BSC: evmChainId(56),
  BASE: evmChainId(8453),
  AVAX: evmChainId(43_114),
} as const satisfies Record<string, ChainId>;
export type ThorchainNetwork = keyof typeof THORCHAIN_NETWORKS;
export const thorchainNetwork = (name: ThorchainNetwork): ChainId => THORCHAIN_NETWORKS[name];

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
