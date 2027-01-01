import type { AssetId, ChainId } from '../ids/caip.ts';
import type { DecimalString } from '../decimal.ts';
import type { LedgerTransaction } from '../ledger/model.ts';
import type { AssetInfo, Balance, ChainFailure, Price } from './model.ts';
import type { PositionReport } from './positions.ts';
import type { WalletAddress } from './wallet.ts';

/**
 * Capability ports (ADR 0002). The domain asks for WHAT it needs; adapters in other packages
 * implement these interfaces for one provider each, and a registry chooses among them.
 */
export interface Provider {
  /** Stable adapter id, also used as `provenance.source` (e.g. `alchemy-portfolio`). */
  readonly id: string;
}

export interface ChainScopedProvider extends Provider {
  /** Chains the adapter can read; the registry never asks for others. */
  supportsChain(chain: ChainId): boolean;
}

export interface BalanceRequest {
  readonly wallet: WalletAddress;
  readonly chains: readonly ChainId[];
}

/**
 * Every requested chain ends up in exactly one of `covered` (read completely: no balances means
 * the wallet holds nothing there) or `failed`. Balances only refer to covered chains.
 */
export interface BalanceReport {
  readonly balances: readonly Balance[];
  readonly assets: readonly AssetInfo[];
  readonly covered: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
}

export interface BalanceProvider extends ChainScopedProvider {
  getBalances(request: BalanceRequest): Promise<BalanceReport>;
}

export interface LiveHoldingsRequest {
  readonly wallet: WalletAddress;
  readonly chain: ChainId;
  /** Tokens to look at besides the native coin; a chain that lists a wallet's tokens may add others. */
  readonly tokens: readonly AssetId[];
}

/**
 * What a wallet holds on one chain right now, read from its latest state and light enough to be asked
 * every few seconds (ADR 0052). Amounts only, in base units: names, spam and prices are the snapshot's.
 */
export interface LiveHoldingsReader extends ChainScopedProvider {
  /** An asset looked at and not held is in the answer with 0; one that could not be read is left out. */
  liveHoldings(request: LiveHoldingsRequest): Promise<ReadonlyMap<AssetId, bigint>>;
  /** The same look, where tokens live in accounts of their own: also how many of those are open and empty. */
  holdingsAndAccounts?(
    request: LiveHoldingsRequest,
  ): Promise<{ readonly holdings: ReadonlyMap<AssetId, bigint>; readonly emptyAccounts: number }>;
}

/** Positions of a wallet on some chains (Fase 3): staking, delegations, lending, liquidity. */
export interface PositionProvider extends ChainScopedProvider {
  /**
   * The protocols it reads, for a chain read by several providers: when it fails, only the stored
   * positions of these are left as they were. A provider that names none reads the whole chain, and
   * only the first of those is asked.
   */
  readonly protocols?: readonly string[] | undefined;
  getPositions(request: BalanceRequest): Promise<PositionReport>;
}

export interface ActivityRequest {
  readonly wallet: WalletAddress;
  readonly chains: readonly ChainId[];
}

/** `active` ⊆ `checked`; every requested chain is in `checked` or `failed`. */
export interface ActivityReport {
  readonly active: readonly ChainId[];
  readonly checked: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
}

/** Discovers the chains of a family where a wallet has ever been used. */
export interface ChainActivityProvider extends ChainScopedProvider {
  getActivity(request: ActivityRequest): Promise<ActivityReport>;
}

export interface PriceRequest {
  readonly assets: readonly AssetId[];
}

/** Assets without a price are simply missing from `prices`: the router asks the next provider. */
export interface PriceReport {
  readonly prices: readonly Price[];
  /** Descriptive data the provider returned along with prices, if any. */
  readonly assets: readonly AssetInfo[];
}

export interface PriceProvider extends ChainScopedProvider {
  getPrices(request: PriceRequest): Promise<PriceReport>;
}

/** A coin known only by its ticker (held on an exchange, Fase 8a) and its price there. */
export interface TickerCoin {
  readonly symbol: string;
  readonly usd: DecimalString;
}

/** The name and logo of a coin known only by its ticker. */
export interface TickerCoinInfo {
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | undefined;
}

/**
 * Names and logos of coins known only by their ticker: matched by symbol AND by price, since a
 * ticker alone may name several coins. Coins it cannot match are left out.
 */
export interface CoinDescriber extends Provider {
  describe(coins: readonly TickerCoin[]): Promise<TickerCoinInfo[]>;
}

export interface DailyPriceRequest {
  readonly asset: AssetId;
  /** First day wanted (UTC). */
  readonly from: Date;
  /** Days wanted from `from`, at most the provider's `maxDays`. */
  readonly days: number;
}

/**
 * Past prices, one per day, for the value of a portfolio before it was tracked (Fase 4, block
 * 4d). `provenance.fetchedAt` of each price is the moment the price refers to. An asset the
 * provider does not know gives no prices; provider failures throw.
 */
export interface PriceHistoryProvider extends ChainScopedProvider {
  /** Days one request can cover. */
  readonly maxDays: number;
  getDailyPrices(request: DailyPriceRequest): Promise<readonly Price[]>;
}

/** What a campaign pays for: supplying to a lending market, a liquidity pool, holding or staking a token. */
export type CampaignAction = 'lend' | 'pool' | 'hold' | 'stake';

/**
 * An incentive campaign (block 3h): rewards in tokens that a protocol or its partners pay for a
 * limited time on top of a pool's own rate. Campaigns paying points are not here (airdrops).
 */
export interface IncentiveCampaign {
  /** The provider's id of the campaign. */
  readonly id: string;
  readonly chainId: ChainId;
  /** The provider's title (`Supply to Gauntlet USDG vault on Morpho`). */
  readonly name: string;
  readonly action: CampaignAction;
  /** The provider's protocol id (`morpho`, `aave`), its name and site. */
  readonly protocol: string | null;
  readonly protocolName: string | null;
  readonly protocolUrl: string | null;
  /** Tokens deposited (upper-case symbols and USD prices, same order; a vault's share token included). */
  readonly depositSymbols: readonly string[];
  readonly depositPrices: readonly (DecimalString | null)[];
  readonly tvlUsd: DecimalString;
  /** Yearly percent paid in reward tokens; the pool's own rate apart, when known. */
  readonly apr: DecimalString;
  readonly nativeApr: DecimalString | null;
  readonly rewardSymbols: readonly string[];
  /** When the last campaign on it ends. */
  readonly endsAt: Date | null;
  /** Where to deposit, on the protocol's site. */
  readonly url: string | null;
}

export interface IncentiveProvider extends Provider {
  getCampaigns(minTvlUsd: DecimalString): Promise<readonly IncentiveCampaign[]>;
}

/** Width of a candle: an hour, or a day (UTC). */
export type CandleInterval = '1h' | '1d';

/** Open, high, low and close of one interval, in USD (ADR 0021). */
export interface Candle {
  /** Start of the interval. */
  readonly start: Date;
  readonly open: DecimalString;
  readonly high: DecimalString;
  readonly low: DecimalString;
  readonly close: DecimalString;
}

/** An asset whose price chart is wanted, with its symbol (an exchange knows coins by symbol). */
export interface ChartAsset {
  readonly asset: AssetId;
  readonly symbol: string | null;
  /** Today's price when known: a market found by ticker alone must trade near it. */
  readonly priceUsd?: DecimalString | undefined;
}

export interface CandleRequest {
  readonly assets: readonly ChartAsset[];
  readonly interval: CandleInterval;
  /** First interval wanted; the provider may start later (it has no older data). */
  readonly from: Date;
  /** Intervals wanted from `from`, at most the provider's `maxCandles`. */
  readonly count: number;
}

/**
 * Price candles (ADR 0021): real ones from an exchange, or points of a price feed as candles. The
 * answer has the assets the provider could read; the others are absent, for the next provider.
 */
export interface CandleProvider extends Provider {
  /** Candles one request can return per asset. */
  readonly maxCandles: number;
  supports(asset: ChartAsset): boolean;
  getCandles(request: CandleRequest): Promise<ReadonlyMap<AssetId, readonly Candle[]>>;
}

/**
 * A yield-bearing pool of a DeFi protocol (Fase 3, block 3d): what it pays per year, for the
 * yearly return of positions and for suggestions. Percentages, not fractions.
 */
export interface YieldPool {
  /** The provider's id of the pool. */
  readonly poolId: string;
  readonly chainId: ChainId;
  /** Protocol slug, e.g. `aave-v3`, `lido`. */
  readonly project: string;
  readonly symbol: string;
  /** Tokens deposited (the coin itself for single-asset pools). */
  readonly underlying: readonly AssetId[];
  /**
   * Symbol and USD price of each underlying token, in the same order (null when unknown): they
   * tell which coin a token is (ADR 0020).
   */
  readonly underlyingSymbols: readonly (string | null)[];
  readonly underlyingPrices: readonly (DecimalString | null)[];
  readonly tvlUsd: DecimalString;
  /** Total yearly yield in percent; null when the provider has none. */
  readonly apy: DecimalString | null;
  readonly apyBase: DecimalString | null;
  readonly apyReward: DecimalString | null;
  /**
   * What borrowing the pool's own token costs per year, in percent, minus what the protocol pays
   * borrowers in rewards (so it can be negative). Null when unknown, or when the pool cannot lend
   * its token: collateral only, or a market whose loans are in another coin.
   */
  readonly apyBorrow: DecimalString | null;
  readonly stablecoin: boolean;
  /** Impermanent loss is possible (liquidity of two volatile assets). */
  readonly ilRisk: boolean;
  /** The provider's note on the pool (`Expert Mode`, a lock period…), null when none. */
  readonly poolMeta: string | null;
  /** Average total yield of the last 30 days, in percent: steadier than today's rate (block 3e-3). */
  readonly apyMean30d: DecimalString | null;
  /** Days of rates the provider has for the pool: a young pool's rate says little yet. */
  readonly apyDays: number | null;
  /** The provider flags the rate as anomalous against the pool's own history. */
  readonly outlier: boolean;
  /** Symbols (upper case) of the tokens the rewards are paid in, when known. */
  readonly rewardSymbols: readonly string[];
  /** Page of the pool on the provider's site, to look at it before depositing. */
  readonly url: string | null;
}

/**
 * What is known about a DeFi protocol (ADR 0020): size, age, audits and its latest hack, to tell
 * how much a yield there can be trusted. Unknown values are null.
 */
export interface ProtocolInfo {
  /** Slug shared with the yield pools (`aave-v3`, `lido`). */
  readonly slug: string;
  readonly name: string;
  /** The provider's category (`Lending`, `Liquid Staking`, `Dexs`, `RWA`…). */
  readonly category: string | null;
  readonly tvlUsd: DecimalString | null;
  /** TVL change over 7 days, in percent. */
  readonly tvlChange7d: DecimalString | null;
  /** When the provider started tracking it; null for the oldest ones, listed before that was recorded. */
  readonly listedAt: Date | null;
  /** Audits the provider knows of. */
  readonly audits: number | null;
  readonly url: string | null;
  readonly lastHack: { readonly at: Date; readonly lostUsd: DecimalString | null } | null;
}

/** DeFi protocols with at least `minTvlUsd` of deposits. Provider failures throw. */
export interface ProtocolInfoProvider extends Provider {
  getProtocols(minTvlUsd: DecimalString): Promise<readonly ProtocolInfo[]>;
}

/** Yields of DeFi pools on the supported chains. Provider failures throw. */
export interface YieldPoolProvider extends Provider {
  /** Pools with at least `minTvlUsd` of deposits. */
  getPools(minTvlUsd: DecimalString): Promise<readonly YieldPool[]>;
}

/**
 * The page where one deposits into a yield pool, on the protocol's own app (ADR 0036). The pool id
 * is the one of the YieldPoolProvider. Null when the pool is unknown or the provider has no https
 * link for it; provider failures throw.
 */
export interface PoolLinkProvider extends Provider {
  getDepositUrl(poolId: string): Promise<string | null>;
}

/**
 * Resolves the names of a name service (ENS, SNS, TON DNS) to the wallet address they point to
 * (ADR 0016). `undefined` means the name is not registered or points nowhere; provider failures throw.
 */
export interface NameResolver extends Provider {
  /** Family of the addresses this service returns (`eip155` for ENS, `solana` for SNS...). */
  readonly namespace: string;
  supportsName(name: string): boolean;
  resolve(name: string): Promise<string | undefined>;
}

/** Whether an account name exists, for families whose accounts are names (Steem, Hive). */
export interface AccountDirectory extends Provider {
  readonly namespace: string;
  exists(name: string): Promise<boolean>;
}

export interface HistoryRequest {
  readonly wallet: WalletAddress;
  readonly chain: ChainId;
  /** What the adapter returned last time for this wallet and chain; undefined on the first step. */
  readonly state?: string | undefined;
  /** Of the given hashes, those already stored: the adapter does not rebuild them again. */
  readonly known: (hashes: readonly string[]) => Promise<ReadonlySet<string>>;
  /**
   * Nothing older is read, and the history is complete once it gets there (followed wallets,
   * ADR 0032). Adapters that do not support it read the whole history: callers pick those that do.
   */
  readonly notBefore?: Date | undefined;
  /**
   * Hashes of stored transactions whose programs were never read (stored before Fase 2 A4), at
   * most `limit`: adapters that read programs read them again. Absent where none can be missing.
   */
  readonly unreadPrograms?: ((limit: number) => Promise<string[]>) | undefined;
}

export interface HistoryStep {
  readonly transactions: readonly LedgerTransaction[];
  /** Descriptive data of the assets moved, when the provider has it. */
  readonly assets: readonly AssetInfo[];
  /** Opaque progress to store and pass back at the next step (adapter-specific). */
  readonly state: string;
  /** True once the history has been read down to the wallet's first transaction. */
  readonly complete: boolean;
  /**
   * Block up to which every transaction of the wallet is stored (when the adapter knows it): the
   * balance check stops there, so a transaction not read yet is never taken for a gap.
   */
  readonly coveredThrough?: bigint | undefined;
  /** Hashes of `unreadPrograms` the source no longer gives back: stored as calling no program. */
  readonly unreadable?: readonly string[] | undefined;
}

/**
 * The wallet's native balance at the end of any past block, and the time of a block (archive
 * RPC), for the balance check of the history (block 4d).
 */
export interface NativeBalanceReader extends ChainScopedProvider {
  /** The native coin whose balance is read on a supported chain. */
  nativeAsset(chain: ChainId): AssetId;
  balanceAt(wallet: WalletAddress, chain: ChainId, block: bigint): Promise<bigint>;
  blockTime(chain: ChainId, block: bigint): Promise<Date>;
}

/**
 * Transaction history of a wallet on one chain (Fase 4, ADR 0017), read in bounded steps: new
 * transactions first, then further back, so a long history fills in gradually within the
 * providers' free limits.
 */
export interface HistoryProvider extends ChainScopedProvider {
  syncStep(request: HistoryRequest): Promise<HistoryStep>;
}
