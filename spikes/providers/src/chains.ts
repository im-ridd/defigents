import { NATIVE, type TokenKey } from './types.ts';

/**
 * EVM chains covered by the spike, with each provider's identifier.
 * Several identifiers are unverified on purpose: the spike reports which ones fail.
 */
export interface EvmChain {
  id: string;
  chainId: number;
  alchemy: string;
  drpc: string;
  llama: string;
  nativeCoingecko: string;
  /** Other slugs Alchemy uses for the same network in its responses (e.g. matic-mainnet). */
  alchemyAliases: readonly string[];
  multicall: `0x${string}`;
  nativeAliases: readonly string[];
}

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const ZKSYNC_MULTICALL3 = '0xF9cda624FBC7e059355ce98a31693d299FACd963';

function chain(
  id: string,
  chainId: number,
  ids: { alchemy: string; drpc: string; llama: string; native: string },
  extra: Partial<Pick<EvmChain, 'multicall' | 'nativeAliases' | 'alchemyAliases'>> = {},
): EvmChain {
  return {
    id,
    chainId,
    alchemy: ids.alchemy,
    alchemyAliases: extra.alchemyAliases ?? [],
    drpc: ids.drpc,
    llama: ids.llama,
    nativeCoingecko: ids.native,
    multicall: extra.multicall ?? MULTICALL3,
    nativeAliases: extra.nativeAliases ?? [],
  };
}

export const EVM_CHAINS: readonly EvmChain[] = [
  chain('ethereum', 1, { alchemy: 'eth-mainnet', drpc: 'ethereum', llama: 'ethereum', native: 'ethereum' }),
  chain('arbitrum', 42161, { alchemy: 'arb-mainnet', drpc: 'arbitrum', llama: 'arbitrum', native: 'ethereum' }),
  chain('base', 8453, { alchemy: 'base-mainnet', drpc: 'base', llama: 'base', native: 'ethereum' }),
  chain('optimism', 10, { alchemy: 'opt-mainnet', drpc: 'optimism', llama: 'optimism', native: 'ethereum' }),
  chain('bnb', 56, { alchemy: 'bnb-mainnet', drpc: 'bsc', llama: 'bsc', native: 'binancecoin' }),
  chain(
    'polygon',
    137,
    { alchemy: 'polygon-mainnet', drpc: 'polygon', llama: 'polygon', native: 'polygon-ecosystem-token' },
    { nativeAliases: ['0x0000000000000000000000000000000000001010'], alchemyAliases: ['matic-mainnet'] },
  ),
  chain('avalanche', 43114, { alchemy: 'avax-mainnet', drpc: 'avalanche', llama: 'avax', native: 'avalanche-2' }),
  chain('linea', 59144, { alchemy: 'linea-mainnet', drpc: 'linea', llama: 'linea', native: 'ethereum' }),
  chain('scroll', 534352, { alchemy: 'scroll-mainnet', drpc: 'scroll', llama: 'scroll', native: 'ethereum' }),
  chain(
    'zksync',
    324,
    { alchemy: 'zksync-mainnet', drpc: 'zksync', llama: 'era', native: 'ethereum' },
    { multicall: ZKSYNC_MULTICALL3 },
  ),
  chain('mantle', 5000, { alchemy: 'mantle-mainnet', drpc: 'mantle', llama: 'mantle', native: 'mantle' }),
  chain('sonic', 146, { alchemy: 'sonic-mainnet', drpc: 'sonic', llama: 'sonic', native: 'sonic-3' }),
  chain('berachain', 80094, {
    alchemy: 'berachain-mainnet',
    drpc: 'berachain',
    llama: 'berachain',
    native: 'berachain-bera',
  }),
  chain('hyperevm', 999, {
    alchemy: 'hyperliquid-mainnet',
    drpc: 'hyperliquid',
    llama: 'hyperliquid',
    native: 'hyperliquid',
  }),
  chain('unichain', 130, { alchemy: 'unichain-mainnet', drpc: 'unichain', llama: 'unichain', native: 'ethereum' }),
  chain('blast', 81457, { alchemy: 'blast-mainnet', drpc: 'blast', llama: 'blast', native: 'ethereum' }),
  chain('gnosis', 100, { alchemy: 'gnosis-mainnet', drpc: 'gnosis', llama: 'xdai', native: 'xdai' }),
];

const GLOBAL_NATIVE_ALIASES = new Set(['0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee']);

export function chainById(id: string): EvmChain | undefined {
  return EVM_CHAINS.find((c) => c.id === id);
}

export function chainByChainId(chainId: number): EvmChain | undefined {
  return EVM_CHAINS.find((c) => c.chainId === chainId);
}

export function chainByAlchemy(slug: string): EvmChain | undefined {
  return EVM_CHAINS.find((c) => c.alchemy === slug || c.alchemyAliases.includes(slug));
}

export interface SelectedChains {
  chains: EvmChain[];
  unknown: string[];
}

/** Empty list means "scan every chain in the registry". */
export function selectChains(requested: readonly string[] | null | undefined): SelectedChains {
  if (!requested || requested.length === 0) return { chains: [...EVM_CHAINS], unknown: [] };
  const chains = EVM_CHAINS.filter((c) => requested.includes(c.id));
  const unknown = requested.filter((id) => !chainById(id));
  return { chains, unknown };
}

/** Lowercases EVM addresses and folds every "native coin" alias into `NATIVE`. */
export function normalizeEvmToken(chain: EvmChain | undefined, address: string | null | undefined): TokenKey {
  if (!address) return NATIVE;
  const lower = address.toLowerCase();
  if (GLOBAL_NATIVE_ALIASES.has(lower) || chain?.nativeAliases.includes(lower)) return NATIVE;
  return lower;
}
