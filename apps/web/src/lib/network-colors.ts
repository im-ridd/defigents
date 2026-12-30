import { PART_FILLS } from './theme.ts';

/**
 * Each network in the colour people know it by, made light enough for the dark page (the values are
 * in `app/theme.css`). A network whose own colour is black or white has none here.
 */
const NETWORK_FILLS: ReadonlyMap<string, string> = new Map([
  ['bip122:000000000019d6689c085ae165831e93', 'bg-net-bitcoin'],
  ['bip122:12a765e31ffd4059bada1e25190f6e98', 'bg-net-litecoin'],
  ['bip122:1a91e3dace36e2be3bf030a65679fe82', 'bg-net-dogecoin'],
  ['steem:00000000000000000000000000000000', 'bg-net-steem'],
  ['hive:beeab0de000000000000000000000000', 'bg-net-hive'],
  ['tron:728126428', 'bg-net-tron'],
  ['ton:-239', 'bg-net-ton'],
  ['cosmos:cosmoshub-4', 'bg-net-cosmos'],
  ['cosmos:thorchain-1', 'bg-net-thorchain'],
  ['kaspa:mainnet', 'bg-net-kaspa'],
  ['eip155:1', 'bg-net-ethereum'],
  ['eip155:10', 'bg-net-optimism'],
  ['eip155:25', 'bg-net-cronos'],
  ['eip155:56', 'bg-net-bnb'],
  ['eip155:100', 'bg-net-gnosis'],
  ['eip155:130', 'bg-net-unichain'],
  ['eip155:137', 'bg-net-polygon'],
  ['eip155:143', 'bg-net-monad'],
  ['eip155:324', 'bg-net-zksync'],
  ['eip155:999', 'bg-net-hyperliquid'],
  ['eip155:8453', 'bg-net-base'],
  ['eip155:42161', 'bg-net-arbitrum'],
  ['eip155:42220', 'bg-net-celo'],
  ['eip155:43114', 'bg-net-avalanche'],
  ['eip155:57073', 'bg-net-ink'],
  ['eip155:59144', 'bg-net-linea'],
  ['eip155:80094', 'bg-net-berachain'],
  ['eip155:81457', 'bg-net-blast'],
  ['eip155:534352', 'bg-net-scroll'],
  ['venue:hyperliquid', 'bg-net-hyperliquid'],
  ['cex:binance', 'bg-net-bnb'],
]);

/** The colour of a network; one it has no colour for takes the one of its place among the parts. */
export function networkFill(chainId: string, place: number): string {
  if (chainId.startsWith('solana:')) return 'bg-net-solana';
  return NETWORK_FILLS.get(chainId) ?? PART_FILLS[place % PART_FILLS.length] ?? PART_FILLS[0];
}
