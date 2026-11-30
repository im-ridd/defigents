import { evmChainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * EVM chains the app knows (ADR 0008). Native coins use their SLIP-44 coin type (CAIP-19),
 * checked against satoshilabs/slips on 2026-11-30. Mantle is left out on purpose: MNT has no
 * SLIP-44 coin type yet, so its native asset has no standard identifier.
 *
 * `alchemy` and `drpc` are the network slugs of those RPC services; absent = not available there
 * (Gnosis and Blast have no Alchemy subdomain, see research §6).
 */
export interface EvmChain {
  readonly chainId: ChainId;
  readonly evmId: number;
  readonly name: string;
  readonly nativeSymbol: string;
  readonly nativeAsset: AssetId;
  readonly multicall3: `0x${string}`;
  readonly alchemy?: string | undefined;
  readonly drpc?: string | undefined;
  /** Contract addresses some providers use for the native coin (lowercase). */
  readonly nativeAliases: readonly string[];
}

const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const ZKSYNC_MULTICALL3 = '0xf9cda624fbc7e059355ce98a31693d299facd963';
const ETH = 60;

interface ChainSpec {
  name: string;
  symbol: string;
  slip44: number;
  alchemy?: string;
  drpc?: string;
  multicall3?: `0x${string}`;
  nativeAliases?: string[];
}

function defineChain(evmId: number, spec: ChainSpec): EvmChain {
  const chainId = evmChainId(evmId);
  return {
    chainId,
    evmId,
    name: spec.name,
    nativeSymbol: spec.symbol,
    nativeAsset: nativeAssetId(chainId, spec.slip44),
    multicall3: spec.multicall3 ?? MULTICALL3,
    alchemy: spec.alchemy,
    drpc: spec.drpc,
    nativeAliases: spec.nativeAliases ?? [],
  };
}

export const EVM_CHAINS: readonly EvmChain[] = [
  defineChain(1, { name: 'Ethereum', symbol: 'ETH', slip44: ETH, alchemy: 'eth-mainnet', drpc: 'ethereum' }),
  defineChain(42161, { name: 'Arbitrum One', symbol: 'ETH', slip44: ETH, alchemy: 'arb-mainnet', drpc: 'arbitrum' }),
  defineChain(8453, { name: 'Base', symbol: 'ETH', slip44: ETH, alchemy: 'base-mainnet', drpc: 'base' }),
  defineChain(10, { name: 'OP Mainnet', symbol: 'ETH', slip44: ETH, alchemy: 'opt-mainnet', drpc: 'optimism' }),
  defineChain(56, { name: 'BNB Smart Chain', symbol: 'BNB', slip44: 714, alchemy: 'bnb-mainnet', drpc: 'bsc' }),
  defineChain(137, {
    name: 'Polygon',
    symbol: 'POL',
    slip44: 966,
    alchemy: 'polygon-mainnet',
    drpc: 'polygon',
    nativeAliases: ['0x0000000000000000000000000000000000001010'],
  }),
  defineChain(43114, {
    name: 'Avalanche C-Chain',
    symbol: 'AVAX',
    slip44: 9000,
    alchemy: 'avax-mainnet',
    drpc: 'avalanche',
  }),
  defineChain(59144, { name: 'Linea', symbol: 'ETH', slip44: ETH, alchemy: 'linea-mainnet', drpc: 'linea' }),
  defineChain(534352, { name: 'Scroll', symbol: 'ETH', slip44: ETH, alchemy: 'scroll-mainnet', drpc: 'scroll' }),
  defineChain(324, {
    name: 'zkSync Era',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'zksync-mainnet',
    drpc: 'zksync',
    multicall3: ZKSYNC_MULTICALL3,
    nativeAliases: ['0x000000000000000000000000000000000000800a'],
  }),
  defineChain(146, { name: 'Sonic', symbol: 'S', slip44: 10007, alchemy: 'sonic-mainnet', drpc: 'sonic' }),
  defineChain(80094, {
    name: 'Berachain',
    symbol: 'BERA',
    slip44: 8008,
    alchemy: 'berachain-mainnet',
    drpc: 'berachain',
  }),
  defineChain(999, {
    name: 'HyperEVM',
    symbol: 'HYPE',
    slip44: 2457,
    alchemy: 'hyperliquid-mainnet',
    drpc: 'hyperliquid',
  }),
  defineChain(130, { name: 'Unichain', symbol: 'ETH', slip44: ETH, alchemy: 'unichain-mainnet', drpc: 'unichain' }),
  defineChain(81457, { name: 'Blast', symbol: 'ETH', slip44: ETH, drpc: 'blast' }),
  defineChain(100, { name: 'Gnosis', symbol: 'XDAI', slip44: 700, drpc: 'gnosis' }),
];

const BY_ID = new Map(EVM_CHAINS.map((chain) => [chain.chainId, chain]));
const GLOBAL_NATIVE_ALIASES = new Set(['0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee']);

export function findEvmChain(chain: ChainId): EvmChain | undefined {
  return BY_ID.get(chain);
}

export function evmChainByEvmId(evmId: number): EvmChain | undefined {
  return BY_ID.get(evmChainId(evmId));
}

/** True when a provider's token address actually means the native coin of `chain`. */
export function isNativeAlias(chain: EvmChain, address: string): boolean {
  const lower = address.toLowerCase();
  return GLOBAL_NATIVE_ALIASES.has(lower) || chain.nativeAliases.includes(lower);
}
