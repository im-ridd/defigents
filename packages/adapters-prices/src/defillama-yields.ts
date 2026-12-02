import {
  assetId,
  compareDecimals,
  decimalFromNumber,
  type AssetId,
  type ChainId,
  type DecimalString,
  type YieldPool,
  type YieldPoolProvider,
} from '@defigents/core';
import { evmChainByEvmId, isNativeAlias, type EvmChain } from '@defigents/evm';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { SOLANA_MAINNET } from '@defigents/solana';
import { TRON_MAINNET } from '@defigents/tron';
import { z } from 'zod';
import { llamaKey, readLlamaCoins, type LlamaCoin } from './defillama.ts';

export const DEFILLAMA_YIELDS_URL = 'https://yields.llama.fi/pools';

/** DefiLlama Yields chain names of the EVM chains we read (checked on the live list, 2026-12-02). */
const EVM_IDS: Readonly<Record<string, number>> = {
  Ethereum: 1,
  Arbitrum: 42161,
  Base: 8453,
  'OP Mainnet': 10,
  BSC: 56,
  Polygon: 137,
  Avalanche: 43114,
  Linea: 59144,
  Scroll: 534352,
  'zkSync Era': 324,
  Sonic: 146,
  Berachain: 80094,
  'Hyperliquid L1': 999,
  Unichain: 130,
  Blast: 81457,
  Gnosis: 100,
};

const PoolSchema = z.object({
  pool: z.string().min(1),
  chain: z.string(),
  project: z.string().min(1),
  symbol: z.string(),
  tvlUsd: z.number().nonnegative(),
  apy: z.number().nullish(),
  apyBase: z.number().nullish(),
  apyReward: z.number().nullish(),
  stablecoin: z.boolean().nullish(),
  ilRisk: z.string().nullish(),
  underlyingTokens: z.array(z.string()).nullish(),
  poolMeta: z.string().nullish(),
});
type RawPool = z.infer<typeof PoolSchema>;
const ResponseSchema = z.object({ data: z.array(z.unknown()) });

interface Chain {
  readonly chainId: ChainId;
  readonly token: (address: string) => AssetId | undefined;
}

/** DefiLlama Yields writes the native coin of a pool (Lido's ETH) as the zero address. */
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

function evmChain(chain: EvmChain): Chain {
  return {
    chainId: chain.chainId,
    token: (address) =>
      address === ZERO_ADDRESS || isNativeAlias(chain, address)
        ? chain.nativeAsset
        : assetId(chain.chainId, 'erc20', address.toLowerCase()),
  };
}

function chainOf(name: string): Chain | undefined {
  const evmId = EVM_IDS[name];
  const evm = evmId === undefined ? undefined : evmChainByEvmId(evmId);
  if (evm) return evmChain(evm);
  if (name === 'Solana') return { chainId: SOLANA_MAINNET, token: (a) => assetId(SOLANA_MAINNET, 'token', a) };
  if (name === 'Tron') return { chainId: TRON_MAINNET, token: (a) => assetId(TRON_MAINNET, 'trc20', a) };
  return undefined;
}

const percent = (value: number | null | undefined): DecimalString | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : decimalFromNumber(value);

function toPool(raw: RawPool, chain: Chain): YieldPool {
  return {
    poolId: raw.pool,
    chainId: chain.chainId,
    project: raw.project,
    symbol: raw.symbol,
    underlying: (raw.underlyingTokens ?? []).flatMap((address) => {
      try {
        const id = chain.token(address);
        return id ? [id] : [];
      } catch {
        // An address the chain's format refuses: the pool keeps its other tokens.
        return [];
      }
    }),
    underlyingSymbols: [],
    underlyingPrices: [],
    tvlUsd: decimalFromNumber(raw.tvlUsd),
    apy: percent(raw.apy),
    apyBase: percent(raw.apyBase),
    apyReward: percent(raw.apyReward),
    stablecoin: raw.stablecoin === true,
    ilRisk: raw.ilRisk === 'yes',
    // An empty note is no note.
    poolMeta: raw.poolMeta?.trim().length ? raw.poolMeta.trim() : null,
  };
}

/** Symbol (upper case) and price of each underlying token, from the coins read. */
function withCoins(pool: YieldPool, coins: ReadonlyMap<string, LlamaCoin>): YieldPool {
  const found = pool.underlying.map((asset) => {
    const key = llamaKey(asset);
    return key === undefined ? undefined : coins.get(key.toLowerCase());
  });
  return {
    ...pool,
    underlyingSymbols: found.map((coin) => coin?.symbol?.toUpperCase() ?? null),
    underlyingPrices: found.map((coin) => (coin === undefined ? null : decimalFromNumber(coin.price))),
  };
}

export interface DefiLlamaYieldsOptions {
  /** Client of DefiLlama Yields (`yields.llama.fi`). */
  readonly http: HttpClient;
  /** Client of DefiLlama Coins (`coins.llama.fi`): symbol and price of the tokens deposited (ADR 0020). */
  readonly coinsHttp: HttpClient;
}

/**
 * Yields of DeFi pools from DefiLlama (free, no key): one call for every pool of every chain
 * (about 16,000, 11 MB), kept only on the chains we read and above a minimum TVL. Pools that do
 * not match the schema are skipped one by one. The tokens deposited then get their symbol and
 * price from DefiLlama Coins (about 20 calls), so the suggestions know which coin each one is.
 */
export class DefiLlamaYields implements YieldPoolProvider {
  readonly id = 'defillama-yields';
  readonly #options: DefiLlamaYieldsOptions;

  constructor(options: DefiLlamaYieldsOptions) {
    this.#options = options;
  }

  async getPools(minTvlUsd: DecimalString): Promise<readonly YieldPool[]> {
    const http = this.#options.http;
    const parsed = ResponseSchema.safeParse(await http.json({ url: DEFILLAMA_YIELDS_URL }));
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'yield pools');
    const pools: YieldPool[] = [];
    for (const item of parsed.data.data) {
      const raw = PoolSchema.safeParse(item);
      if (!raw.success) continue;
      const chain = chainOf(raw.data.chain);
      if (!chain || compareDecimals(decimalFromNumber(raw.data.tvlUsd), minTvlUsd) < 0) continue;
      pools.push(toPool(raw.data, chain));
    }
    const keys = new Map<string, string>();
    for (const asset of pools.flatMap((p) => p.underlying)) {
      const key = llamaKey(asset);
      if (key !== undefined) keys.set(key.toLowerCase(), key);
    }
    const coins = await readLlamaCoins(
      this.#options.coinsHttp,
      [...keys.values()].toSorted((a, b) => Number(a > b) - Number(a < b)),
    );
    return pools.map((pool) => withCoins(pool, coins));
  }
}
