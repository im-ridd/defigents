import { evmChainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * EVM chains the app reads (ADR 0008). Native coins use their SLIP-44 coin type (CAIP-19),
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
  /** Alchemy's Transfers API works there; on Sonic it has the RPC only ("EAPIs not enabled", 2026-12-22). */
  readonly alchemyTransfers: boolean;
  readonly drpc?: string | undefined;
  /** Contract addresses some providers use for the native coin (lowercase). */
  readonly nativeAliases: readonly string[];
  /** Wrapped native token (WETH...): its Deposit/Withdrawal events move value without a Transfer. */
  readonly wrappedNative?: string | undefined;
  /**
   * zkSync moves the native coin through a system contract that emits Transfer events, and the
   * fee goes to the bootloader as such a transfer (research §8).
   */
  readonly nativeViaLogs?: { readonly token: string; readonly feeCollector: string } | undefined;
  /**
   * Contract that prices the L1 data fee charged on top of gas (`getL1Fee(bytes)`): the OP Stack's
   * GasPriceOracle and Scroll's L1GasPriceOracle. Absent where the fee is all in gas (Arbitrum, Linea).
   */
  readonly l1FeeOracle?: `0x${string}` | undefined;
  /** Managed wallets can send from this chain (Agents 2); zkSync's gas units do not fit the signer's checks. */
  readonly transfers: boolean;
}

const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const ZKSYNC_MULTICALL3 = '0xf9cda624fbc7e059355ce98a31693d299facd963';
const ETH = 60;
/** WETH predeploy of the OP Stack chains. */
const OP_WETH = '0x4200000000000000000000000000000000000006';
/** GasPriceOracle predeploy of the OP Stack chains. */
const OP_GAS_ORACLE = '0x420000000000000000000000000000000000000f';

interface ChainSpec {
  name: string;
  symbol: string;
  slip44: number;
  alchemy?: string;
  alchemyTransfers?: false;
  drpc?: string;
  multicall3?: `0x${string}`;
  nativeAliases?: string[];
  wrappedNative?: string;
  nativeViaLogs?: { token: string; feeCollector: string };
  l1FeeOracle?: `0x${string}`;
  transfers?: false;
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
    alchemyTransfers: spec.alchemy !== undefined && (spec.alchemyTransfers ?? true),
    drpc: spec.drpc,
    nativeAliases: spec.nativeAliases ?? [],
    wrappedNative: spec.wrappedNative,
    nativeViaLogs: spec.nativeViaLogs,
    l1FeeOracle: spec.l1FeeOracle,
    transfers: spec.transfers ?? true,
  };
}

export const EVM_CHAINS: readonly EvmChain[] = [
  defineChain(1, {
    name: 'Ethereum',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'eth-mainnet',
    drpc: 'ethereum',
    wrappedNative: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  }),
  defineChain(42161, {
    name: 'Arbitrum One',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'arb-mainnet',
    drpc: 'arbitrum',
    wrappedNative: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1',
  }),
  defineChain(8453, {
    name: 'Base',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'base-mainnet',
    drpc: 'base',
    wrappedNative: OP_WETH,
    l1FeeOracle: OP_GAS_ORACLE,
  }),
  defineChain(10, {
    name: 'OP Mainnet',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'opt-mainnet',
    drpc: 'optimism',
    wrappedNative: OP_WETH,
    l1FeeOracle: OP_GAS_ORACLE,
  }),
  defineChain(56, {
    name: 'BNB Smart Chain',
    symbol: 'BNB',
    slip44: 714,
    alchemy: 'bnb-mainnet',
    drpc: 'bsc',
    wrappedNative: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  }),
  defineChain(137, {
    name: 'Polygon',
    symbol: 'POL',
    slip44: 966,
    alchemy: 'polygon-mainnet',
    drpc: 'polygon',
    nativeAliases: ['0x0000000000000000000000000000000000001010'],
    wrappedNative: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270',
  }),
  defineChain(43114, {
    name: 'Avalanche C-Chain',
    symbol: 'AVAX',
    slip44: 9000,
    alchemy: 'avax-mainnet',
    drpc: 'avalanche',
    wrappedNative: '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7',
  }),
  defineChain(59144, { name: 'Linea', symbol: 'ETH', slip44: ETH, alchemy: 'linea-mainnet', drpc: 'linea' }),
  defineChain(534352, {
    name: 'Scroll',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'scroll-mainnet',
    drpc: 'scroll',
    wrappedNative: '0x5300000000000000000000000000000000000004',
    l1FeeOracle: '0x5300000000000000000000000000000000000002',
  }),
  defineChain(324, {
    name: 'zkSync Era',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'zksync-mainnet',
    drpc: 'zksync',
    multicall3: ZKSYNC_MULTICALL3,
    nativeAliases: ['0x000000000000000000000000000000000000800a'],
    wrappedNative: '0x5aea5775959fbc2557cc8789bc1bf90a239d9a91',
    nativeViaLogs: {
      token: '0x000000000000000000000000000000000000800a',
      feeCollector: '0x0000000000000000000000000000000000008001',
    },
    transfers: false,
  }),
  defineChain(146, {
    name: 'Sonic',
    symbol: 'S',
    slip44: 10007,
    alchemy: 'sonic-mainnet',
    alchemyTransfers: false,
    drpc: 'sonic',
  }),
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
  defineChain(130, {
    name: 'Unichain',
    symbol: 'ETH',
    slip44: ETH,
    alchemy: 'unichain-mainnet',
    drpc: 'unichain',
    wrappedNative: OP_WETH,
    l1FeeOracle: OP_GAS_ORACLE,
  }),
  defineChain(81457, {
    name: 'Blast',
    symbol: 'ETH',
    slip44: ETH,
    drpc: 'blast',
    wrappedNative: '0x4300000000000000000000000000000000000004',
    l1FeeOracle: OP_GAS_ORACLE,
  }),
  // Cronos (block 1b-2, ADR 0030): no Alchemy; history from its explorer, CRO is SLIP-44 394.
  defineChain(25, {
    name: 'Cronos',
    symbol: 'CRO',
    slip44: 394,
    drpc: 'cronos',
    wrappedNative: '0x5c7f8a570d578ed84e63fdfa7b1ee72deae1ae23',
  }),
];

/**
 * Chains the platform no longer reads (Gnosis since 2026-12-16: errors in production, a network no
 * one used). Still known, so third-party data that names them (prices, yields) maps as before; the
 * worker reads, discovers and swaps only on `EVM_CHAINS`.
 */
const RETIRED_EVM_CHAINS: readonly EvmChain[] = [
  defineChain(100, { name: 'Gnosis', symbol: 'XDAI', slip44: 700, drpc: 'gnosis' }),
];

const BY_ID = new Map([...EVM_CHAINS, ...RETIRED_EVM_CHAINS].map((chain) => [chain.chainId, chain]));
const GLOBAL_NATIVE_ALIASES = new Set(['0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee']);

export function findEvmChain(chain: ChainId): EvmChain | undefined {
  return BY_ID.get(chain);
}

/** The chain with an EIP-155 id; undefined for a number that is none (Zerion has listed a network with id 0). */
export function evmChainByEvmId(evmId: number): EvmChain | undefined {
  return Number.isSafeInteger(evmId) && evmId > 0 ? BY_ID.get(evmChainId(evmId)) : undefined;
}

/** True when a provider's token address actually means the native coin of `chain`. */
export function isNativeAlias(chain: EvmChain, address: string): boolean {
  const lower = address.toLowerCase();
  return GLOBAL_NATIVE_ALIASES.has(lower) || chain.nativeAliases.includes(lower);
}
