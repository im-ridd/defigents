import {
  assetId,
  compareDecimals,
  decimal,
  decimalFromNumber,
  subtractDecimals,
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
/** Loans of the same pools: what borrowing costs. */
export const DEFILLAMA_LOANS_URL = 'https://yields.llama.fi/lendBorrow';
/** Page of one pool on DefiLlama's site. */
const POOL_PAGE_URL = 'https://defillama.com/yields/pool/';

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
  apyMean30d: z.number().nullish(),
  count: z.number().int().nonnegative().nullish(),
  outlier: z.boolean().nullish(),
  rewardTokens: z.array(z.string()).nullish(),
});
type RawPool = z.infer<typeof PoolSchema>;
const ResponseSchema = z.object({ data: z.array(z.unknown()) });

const LoanSchema = z.object({
  pool: z.string().min(1),
  apyBaseBorrow: z.number().nullish(),
  apyRewardBorrow: z.number().nullish(),
  /** Symbol of the coin lent, when it is not told by the pool's own token. */
  mintedCoin: z.string().nullish(),
});
type RawLoan = z.infer<typeof LoanSchema>;

interface Chain {
  readonly chainId: ChainId;
  /** Our id of a token of the pool; the pool's symbol tells the zero address apart (see below). */
  readonly token: (address: string, poolSymbol: string) => AssetId | undefined;
}

/** DefiLlama Yields writes the native coin of a pool (Lido's ETH) as the zero address. */
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/**
 * DefiLlama writes the zero address for the coin a pool stakes, which is usually the chain's own
 * (BNB staking on BSC) but not always: Binance's staked ETH on BSC (WBETH) also says zero. A pool
 * named after ETH on a chain whose coin is not ETH takes ETH, not that coin: left unknown.
 */
function stakesForeignEth(chain: EvmChain, poolSymbol: string): boolean {
  const symbol = poolSymbol.toUpperCase();
  return chain.nativeSymbol !== 'ETH' && symbol.includes('ETH') && !symbol.includes(chain.nativeSymbol);
}

function evmChain(chain: EvmChain): Chain {
  return {
    chainId: chain.chainId,
    token: (address, poolSymbol) => {
      if (address === ZERO_ADDRESS) return stakesForeignEth(chain, poolSymbol) ? undefined : chain.nativeAsset;
      return isNativeAlias(chain, address) ? chain.nativeAsset : assetId(chain.chainId, 'erc20', address.toLowerCase());
    },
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

/** Our ids of the tokens; an address the chain's format refuses is skipped, the others are kept. */
function tokensOf(addresses: readonly string[] | null | undefined, chain: Chain, poolSymbol: string): AssetId[] {
  return (addresses ?? []).flatMap((address) => {
    try {
      const id = chain.token(address, poolSymbol);
      return id ? [id] : [];
    } catch {
      return [];
    }
  });
}

/**
 * A market of one collateral and one loan coin, by its note (`JupSOL/USDC`, `USDe/PYUSD (Sentora
 * Market)`): its cost is of the second coin. `SOL/BTC Market` is a market of many tokens instead.
 */
function lendsAnotherCoin(raw: RawPool, loan: RawLoan): boolean {
  const minted = loan.mintedCoin?.toUpperCase();
  if (minted !== undefined) return minted !== raw.symbol.toUpperCase();
  return /^[^\s/]+\/[^\s/]+(?: \(.*\))?$/.test(raw.poolMeta?.trim() ?? '');
}

/** Yearly cost of a loan in the pool's own token, net of what borrowers are paid; null when unknown. */
function borrowCost(raw: RawPool, loan: RawLoan | undefined): DecimalString | null {
  const base = percent(loan?.apyBaseBorrow);
  if (loan === undefined || base === null || lendsAnotherCoin(raw, loan)) return null;
  return subtractDecimals(base, percent(loan.apyRewardBorrow) ?? decimal('0'));
}

/** A pool with its reward tokens, until their symbols are known. */
interface ReadPool {
  readonly pool: YieldPool;
  readonly rewards: readonly AssetId[];
}

function toPool(raw: RawPool, chain: Chain, loan: RawLoan | undefined): ReadPool {
  const pool: YieldPool = {
    poolId: raw.pool,
    chainId: chain.chainId,
    project: raw.project,
    symbol: raw.symbol,
    underlying: tokensOf(raw.underlyingTokens, chain, raw.symbol),
    underlyingSymbols: [],
    underlyingPrices: [],
    tvlUsd: decimalFromNumber(raw.tvlUsd),
    apy: percent(raw.apy),
    apyBase: percent(raw.apyBase),
    apyReward: percent(raw.apyReward),
    apyBorrow: borrowCost(raw, loan),
    stablecoin: raw.stablecoin === true,
    ilRisk: raw.ilRisk === 'yes',
    // An empty note is no note.
    poolMeta: raw.poolMeta?.trim().length ? raw.poolMeta.trim() : null,
    apyMean30d: percent(raw.apyMean30d),
    apyDays: raw.count ?? null,
    outlier: raw.outlier === true,
    rewardSymbols: [],
    url: `${POOL_PAGE_URL}${encodeURIComponent(raw.pool)}`,
  };
  return { pool, rewards: tokensOf(raw.rewardTokens, chain, '') };
}

const coinOf = (coins: ReadonlyMap<string, LlamaCoin>, asset: AssetId): LlamaCoin | undefined => {
  const key = llamaKey(asset);
  return key === undefined ? undefined : coins.get(key.toLowerCase());
};

/** Symbol (upper case) and price of each underlying token, and the symbols of the rewards, from the coins read. */
function withCoins({ pool, rewards }: ReadPool, coins: ReadonlyMap<string, LlamaCoin>): YieldPool {
  const found = pool.underlying.map((asset) => coinOf(coins, asset));
  const rewardSymbols = rewards.flatMap((asset) => {
    const symbol = coinOf(coins, asset)?.symbol?.toUpperCase();
    return symbol ? [symbol] : [];
  });
  return {
    ...pool,
    underlyingSymbols: found.map((coin) => coin?.symbol?.toUpperCase() ?? null),
    underlyingPrices: found.map((coin) => (coin === undefined ? null : decimalFromNumber(coin.price))),
    rewardSymbols: [...new Set(rewardSymbols)],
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
 * price from DefiLlama Coins (about 20 calls), so the suggestions know which coin each one is, and
 * the reward tokens their symbol. Each pool keeps its 30-day average rate and DefiLlama's outlier
 * flag (block 3e-3). One more call tells what loans cost.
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
    const loans = await this.#loans();
    const pools: ReadPool[] = [];
    for (const item of parsed.data.data) {
      const raw = PoolSchema.safeParse(item);
      if (!raw.success) continue;
      const chain = chainOf(raw.data.chain);
      if (!chain || compareDecimals(decimalFromNumber(raw.data.tvlUsd), minTvlUsd) < 0) continue;
      pools.push(toPool(raw.data, chain, loans.get(raw.data.pool)));
    }
    const keys = new Map<string, string>();
    for (const asset of pools.flatMap((p) => [...p.pool.underlying, ...p.rewards])) {
      const key = llamaKey(asset);
      if (key !== undefined) keys.set(key.toLowerCase(), key);
    }
    const coins = await readLlamaCoins(
      this.#options.coinsHttp,
      [...keys.values()].toSorted((a, b) => Number(a > b) - Number(a < b)),
    );
    return pools.map((pool) => withCoins(pool, coins));
  }

  /** Loans by pool. Without an answer the yields are still worth having: the costs stay unknown until the next reading. */
  async #loans(): Promise<ReadonlyMap<string, RawLoan>> {
    const http = this.#options.http;
    let answer: unknown;
    try {
      answer = await http.json({ url: DEFILLAMA_LOANS_URL });
    } catch (error) {
      if (error instanceof ProviderError) return new Map();
      throw error;
    }
    const list = z.array(z.unknown()).safeParse(answer);
    const loans = (list.data ?? []).flatMap((item) => LoanSchema.safeParse(item).data ?? []);
    return new Map(loans.map((loan) => [loan.pool, loan]));
  }
}
