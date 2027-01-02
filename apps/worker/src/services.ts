import {
  AlchemyPortfolioBalances,
  HeliusDasBalances,
  JupiterLendPositions,
  KaminoPositions,
  MeteoraPositions,
  OrcaPositions,
  RaydiumPositions,
  ZerionBalances,
  ZerionPositions,
  type ZerionOptions,
} from '@defigents/adapters-portfolio';
import {
  BINANCE_GATE,
  BinanceCandles,
  CoinGeckoPrices,
  CoinGeckoTickers,
  DefiLlamaCandles,
  DefiLlamaPoolLinks,
  DefiLlamaPriceHistory,
  DefiLlamaPrices,
  DefiLlamaProtocols,
  DefiLlamaYields,
  isKrakenRateLimit,
  JupiterPrices,
  KrakenPrices,
  MerklCampaigns,
} from '@defigents/adapters-prices';
import type {
  AccountDirectory,
  AirdropExtractor,
  AirdropPointsProvider,
  RewardClaimsProvider,
  VenueActivityProvider,
  ArchMoneyProvider,
  AssetId,
  BalanceProvider,
  CandleProvider,
  ChatChannel,
  ChainActivityProvider,
  ChainId,
  CuratedFeedProvider,
  DecimalString,
  HistoryProvider,
  IncentiveProvider,
  FundingHistoryProvider,
  NewsImageProvider,
  NewsReader,
  LiveHoldingsReader,
  LiquidationStream,
  MarketCandleProvider,
  MarketMetricsProvider,
  PerpQuoteProvider,
  NameResolver,
  NativeBalanceReader,
  PoolLinkProvider,
  PositionProvider,
  PriceHistoryProvider,
  PriceProvider,
  WalletAddress,
  ProjectFactsProvider,
  ProtocolInfoProvider,
  TokenQuoteProvider,
  YieldPoolProvider,
  ExchangeId,
  ExchangeReader,
  PerpAccountReader,
  SmartTraderListProvider,
  TraderLeaderboardProvider,
  TransactionCostReader,
  TokenAccountProvider,
  TransferProvider,
  ChainCallProvider,
  SwapRouteProvider,
  VenueAccounts,
  VenueAdapter,
  VenueCandles,
  VenueCalls,
  VaultListProvider,
  DepositSwapFollower,
  SwapFeeHolder,
  DepositSwapOpener,
  DepositSwapQuoter,
  SwapCoinFinder,
} from '@defigents/core';
import {
  CEX_NAMESPACE,
  cexChainId,
  DirectSwapQuotes,
  evmChainId,
  exchangeOfAddress,
  MarketNetworkCosts,
  ownSwapGas,
  SignedRouteQuotes,
  SwapOutages,
  type OwnSwapCosts,
} from '@defigents/core';
import {
  BinanceExchangeCandles,
  BinancePrices,
  BinanceReader,
  BybitExchangeCandles,
  BybitPrices,
  BybitReader,
  HtxExchangeCandles,
  HtxPrices,
  HtxReader,
  OkxExchangeCandles,
  OkxPrices,
  OkxReader,
} from '@defigents/exchanges';
import {
  AaveHealth,
  AlchemyHistory,
  CRONOS_EXPLORER_API,
  etherscanApi,
  ExplorerHistory,
  isExplorerRateLimit,
  findEvmChain,
  alchemyRpcUrl,
  EvmLiveHoldings,
  EvmNativeBalanceReader,
  drpcUrl,
  EnsResolver,
  EVM_CHAINS,
  evmChainByEvmId,
  evmGasPrice,
  EvmRpcActivity,
  EvmRpcBalances,
  EvmTransfers,
  type RpcUrlResolver,
} from '@defigents/evm';
import {
  ARCH_ANSWERED_STATUSES,
  ARCH_BRIDGE_ANSWERED_STATUSES,
  ArchBridge,
  ArchCandles,
  ArchChain,
  ArchExchange,
  ArchExplorer,
  ArchMarkets,
  ArchMoneyService,
  ArchOrders,
  ArchVenue,
  ArchVenueAccounts,
} from '@defigents/arch';
import {
  BITCOIN_MAINNET,
  bip122ChainsOf,
  BLOCKCYPHER_DOGE_API,
  BlockCypherActivity,
  BlockCypherBalances,
  BlockCypherHistory,
  BLOCKSTREAM_API,
  DOGECOIN_MAINNET,
  LITECOIN,
  LITECOIN_MAINNET,
  LITECOINSPACE_API,
  EsploraActivity,
  EsploraBalances,
  EsploraHistory,
  MEMPOOL_SPACE_API,
  ScanMemo,
} from '@defigents/bitcoin';
import {
  COSMOS_HUB,
  COSMOS_HUB_LCDS,
  CRONOS_POS,
  CRONOS_POS_LCDS,
  cosmosChainOf,
  CosmosActivity,
  CosmosBalances,
  CosmosHistory,
  CosmosLcd,
  CosmosPositions,
  CosmosStakingYields,
  CryptoOrgExplorer,
  THORCHAIN,
  THORCHAIN_LCDS,
  THORCHAIN_MIDGARD,
  ThorchainBonds,
  ThorchainHistory,
  MidgardApi,
} from '@defigents/cosmos';
import { NansenSmartTraders } from '@defigents/adapters-smart-money';
import {
  JUPITER_ANSWERED_STATUSES,
  JupiterRoutes,
  KYBERSWAP_ANSWERED_STATUSES,
  KyberSwapRoutes,
  VELORA_ANSWERED_STATUSES,
  VeloraRoutes,
} from '@defigents/adapters-swaps';
import {
  ACROSS_ANSWERED_STATUSES,
  AcrossRoutes,
  MAYAN_ANSWERED_STATUSES,
  MayanRoutes,
  CHAINFLIP_ANSWERED_STATUSES,
  ChainflipQuotes,
  EXOLIX_ANSWERED_STATUSES,
  ExolixQuotes,
  FixedFloatQuotes,
  NEAR_INTENTS_ANSWERED_STATUSES,
  NearIntentsFees,
  NearIntentsQuotes,
  NearIntentsStatus,
  NearIntentsSwaps,
  NearIntentsCoins,
  QUOTE_ADDRESSES,
  quoteAddress,
  RelayCoins,
  QUOTE_FEE_ACCOUNTS,
  THORCHAIN_ANSWERED_STATUSES,
  THORCHAIN_MEMOLESS_ANSWERED_STATUSES,
  ThorchainCoins,
  ThorchainQuotes,
  ThorchainStatus,
  ThorchainSwaps,
  RELAY_ANSWERED_STATUSES,
  RelayQuotes,
  RelayFees,
  RelayStatus,
  RelaySwaps,
} from '@defigents/adapters-deposit-swaps';
import {
  DefiLlamaProjectFacts,
  DefiLlamaTokenQuotes,
  GeminiAirdropExtractor,
  GeminiNewsReader,
  ImperialPoints,
  MerklRewards,
  PacificaVenue,
  TelegramChannelFeed,
  TelegramChannelPreviews,
  TelegramImages,
} from '@defigents/adapters-airdrops';
import {
  HYPERLIQUID_WEIGHT_PER_MINUTE,
  HyperliquidAccounts,
  HyperliquidApi,
  HyperliquidCandles,
  HyperliquidFundingHistory,
  HyperliquidExchange,
  HyperliquidLeaderboard,
  HyperliquidVaults,
  HyperliquidMarket,
  HyperliquidPerps,
  HyperliquidVenue,
  HyperliquidVenueAccounts,
} from '@defigents/hyperliquid';
import {
  IMPERIAL_READ_STATUSES,
  IMPERIAL_REFUSAL_STATUSES,
  ImperialApi,
  ImperialCalls,
  ImperialCandles,
  ImperialChain,
  ImperialExchange,
  ImperialVenue,
  ImperialVenueAccounts,
} from '@defigents/imperial';
import {
  PACIFICA_READ_STATUSES,
  PACIFICA_REFUSAL_STATUSES,
  PacificaApi,
  PacificaCandles,
  PacificaDeposits,
  PacificaExchange,
  PacificaOrdersApi,
  PacificaVenue as PacificaPerpVenue,
  PacificaVenueAccounts,
} from '@defigents/pacifica';
import {
  ArchPerps,
  AsterFunding,
  AsterPerps,
  BinanceFundingHistory,
  BinanceFutures,
  BinanceLiquidations,
  BinanceOpenInterest,
  BinancePerpCandles,
  BitgetMarket,
  BybitAccountRatio,
  BybitLiquidations,
  BybitOpenInterest,
  CoinbasePremium,
  DefiLlamaDexVolume,
  DefiLlamaHacks,
  DefiLlamaStablecoinChains,
  DefiLlamaStablecoins,
  DefiLlamaTvl,
  DefiLlamaTvlChains,
  DeribitOptionsBook,
  DeribitVolatility,
  DydxMarket,
  CoinGeckoGlobal,
  FearGreedIndex,
  GateMarket,
  ExtendedPerps,
  ImperialPerps,
  LighterFunding,
  LighterPerps,
  PacificaPerps,
  PerpFunding,
  OkxLiquidations,
  OkxMarket,
  PolymarketFed,
} from '@defigents/adapters-market';
import {
  KASPA_API,
  KASPA_MAINNET,
  KaspaActivity,
  KaspaApi,
  KaspaBalances,
  KaspaHistory,
  KaspaScan,
} from '@defigents/kaspa';
import {
  GrapheneActivity,
  GrapheneBalances,
  GrapheneDirectory,
  GrapheneHistory,
  GrapheneNode,
  GraphenePositions,
  GraphenePowerPriceHistory,
  GraphenePowerPrices,
  GrapheneStakingYields,
  HIVE,
  STEEM,
  type GrapheneChain,
} from '@defigents/graphene';
import {
  ActivityRouter,
  BalanceRouter,
  type Clock,
  DEFAULT_GATE_POLICY,
  type FetchFn,
  type GatePolicy,
  GateRegistry,
  type GateStatus,
  HttpClient,
  isJsonRpcRateLimit,
  PriceRouter,
  ProviderRegistry,
  type QuotaStore,
  type ReadingStore,
  type RegistryConfig,
  systemClock,
  WeightBudget,
} from '@defigents/providers';
import {
  heliusRpcUrl,
  SOLANA_MAINNET,
  SOLANA_PUBLIC_RPC,
  SnsResolver,
  SolanaAccounts,
  SolanaHistory,
  SolanaLiveHoldings,
  SolanaPositions,
  SolanaStakingYields,
  SolanaRpcActivity,
  SolanaRpcBalances,
  SolanaStakes,
  SolanaTokenAccounts,
  SolanaTransfers,
} from '@defigents/solana';
import {
  TON_MAINNET,
  TonApiActivity,
  TonApiBalances,
  TonApiHistory,
  TonDnsResolver,
  TonPositions,
  TonStaking,
} from '@defigents/ton';
import {
  TRON_MAINNET,
  TRONGRID_GATE,
  TronGridAccounts,
  TronGridActivity,
  TronGridBalances,
  TronGridHistory,
  TronGridPositions,
  TronscanInternalCalls,
  TronStakingYields,
} from '@defigents/tron';
import { TELEGRAM_ANSWERED_STATUSES, TelegramBot } from '@defigents/adapters-alerts';
import type { WorkerConfig } from './config.ts';
import type { BasketSources } from './jobs/basket-market.ts';
import type { FollowedEvmServices } from './jobs/followed-evm-jobs.ts';
import type { LookupServices } from './jobs/lookup-jobs.ts';
import { fromAny } from './jobs/chain-answer.ts';
import { rentsOf, type OwnSwapJobDeps } from './jobs/own-swap-jobs.ts';
import type { PortfolioServices } from './jobs/portfolio-jobs.ts';
import type { SwapCoinSources } from './jobs/swap-coins.ts';
import { swapPrices } from './jobs/swap-prices.ts';
import type { SwapComparison } from './jobs/swap-quotes.ts';
import { SwapCoinBook } from './swap-coin-book.ts';
import { log } from './log.ts';
import { positionRouter } from './position-router.ts';

/**
 * Registry order per capability (ADR 0005). Each chain gets the first adapters in this order that
 * support it; adapters without a key are simply absent.
 */
export const BALANCE_ORDER = [
  'alchemy-portfolio',
  'helius-das',
  'zerion',
  'alchemy-rpc',
  'drpc',
  'helius-rpc',
  'solana-rpc',
  'steem-nodes',
  'hive-nodes',
  'blockstream',
  'mempool-space',
  'blockcypher',
  'litecoinspace',
  'cosmoshub-polkachu',
  'cosmoshub-cosmos-directory',
  'cronospos-polkachu',
  'cronospos-cosmos-directory',
  'thorchain-liquify',
  'kaspa-api',
  'trongrid',
  'tonapi',
];
export const ACTIVITY_ORDER = [
  'alchemy-rpc',
  'drpc',
  'helius-rpc',
  'solana-rpc',
  'steem-nodes',
  'hive-nodes',
  'blockstream',
  'mempool-space',
  'blockcypher',
  'litecoinspace',
  'cosmoshub-polkachu',
  'cosmoshub-cosmos-directory',
  'cronospos-polkachu',
  'cronospos-cosmos-directory',
  'thorchain-liquify',
  'kaspa-api',
  'trongrid',
  'tonapi',
];
export const PRICE_ORDER = [
  'defillama',
  'coingecko',
  'steem-power-prices',
  'hive-power-prices',
  'htx-tickers',
  'binance-tickers',
  'bybit-tickers',
  'okx-tickers',
];
/** Solana: Jupiter first, it knows the long tail of SPL tokens and their logos (ADR 0012). */
export const PRICE_ORDER_BY_CHAIN: Readonly<Record<string, readonly string[]>> = {
  [SOLANA_MAINNET]: ['jupiter', 'defillama', 'coingecko'],
};

const PRICE_TTL_MS = 5 * 60_000;
const PRICE_MISS_TTL_MS = 6 * 3_600_000;
/** The coins of a managed wallet in view (ADR 0052) are priced once a minute. */
const LIVE_PRICE_TTL_MS = 45_000;
export const KNOWN_TOKENS_PER_CHAIN = 300;

export interface ServiceDependencies {
  readonly quotaStore: QuotaStore;
  /** Readings that a restart must not ask for again (Zerion's positions, ADR 0005). */
  readonly readings: ReadingStore;
  /** Non-spam ERC-20 tokens known on a chain: what the RPC fallback reads. */
  readonly knownTokens: (chain: ChainId) => Promise<readonly AssetId[]>;
  readonly clock?: Clock | undefined;
  /** Injected in tests; defaults to the global fetch. */
  readonly fetch?: FetchFn | undefined;
}

interface HttpOptions {
  /** JSON-RPC: recognise rate limits delivered with HTTP 200. */
  readonly rpc?: boolean;
  /** Rate limits delivered with HTTP 200 in another shape (Etherscan-style explorers). */
  readonly rateLimit?: (body: unknown) => boolean;
  /** Amounts sent as JSON numbers beyond 2^53 (Solana). */
  readonly precise?: boolean;
  /** Large answers (the yield pools list is about 11 MB), or long polls. */
  readonly timeoutMs?: number;
  /** Error statuses explained in the body (Telegram). */
  readonly answered?: readonly number[];
}

interface BuildContext {
  readonly config: WorkerConfig;
  readonly clock: Clock;
  readonly readings: ReadingStore;
  readonly http: (service: string, options?: HttpOptions) => HttpClient;
  readonly tokenHints: (wallet: WalletAddress, chain: ChainId) => Promise<readonly AssetId[]>;
  /** Current USD price of an asset from the price router (Steem/Hive Power is priced from its native coin). */
  readonly nativePrice: (asset: AssetId) => Promise<DecimalString | undefined>;
  /** Past daily prices from DefiLlama, wrapped by the chains that derive some of their prices. */
  readonly llamaHistory: PriceHistoryProvider;
}

interface FamilyAdapters {
  balances: BalanceProvider[];
  activity: ChainActivityProvider[];
  directories?: AccountDirectory[];
  history?: HistoryProvider[];
  prices?: PriceProvider[];
  priceHistory?: PriceHistoryProvider[];
  positions?: PositionProvider[];
  yields?: YieldPoolProvider[];
}

/** Everything the worker serves: the portfolio jobs and the lookups asked by the API. */
export interface WorkerServices extends PortfolioServices {
  readonly lookups: LookupServices;
  /** Transfers of managed wallets (Agents 2), in order of preference for each chain. */
  readonly transfers: readonly TransferProvider[];
  /** What a transaction really cost: the same adapters again. */
  readonly transactionCosts: readonly TransactionCostReader[];
  /** Calls of managed wallets to contracts and programs (Agents 3-8): the same adapters as the transfers. */
  readonly calls: readonly ChainCallProvider[];
  /** Swap routes (Agents 3-8): Jupiter on Solana, KyberSwap and Velora on the EVM chains. */
  readonly swapRoutes: readonly SwapRouteProvider[];
  /** What a swap through an address of ours reads (ADR 0063); undefined where the price of gas is not known. */
  readonly ownSwaps: OwnSwapReads | undefined;
  /** The swap services under comparison (ADR 0056); undefined when it is off. */
  readonly swapComparison: SwapComparison | undefined;
  /** Where the swaps opened with a deposit address stand (ADR 0056). */
  readonly depositSwapFollowers: readonly DepositSwapFollower[];
  /** The coins of the Swap page: what is known now, and the lists it comes from (ADR 0065). */
  readonly swapCoins: ReturnType<typeof swapCoinSources> & { readonly book: SwapCoinBook };
  /** Dollars of any coin of the Swap page. */
  readonly swapPrices: Pick<PriceProvider, 'getPrices'>;
  /** Accounts of managed wallets on venues (Agents 3-5), one per venue and network. */
  readonly venueAccounts: readonly VenueAccounts[];
  /** Venues reached through their own program: deposits, and on some all the account's moves (Agents 8-3, 9-4). */
  readonly venueCalls: readonly VenueCalls[];
  /** The money of managed wallets on Arch, whose account is not at one of their addresses (Agents 9-6a). */
  readonly arch: ArchMoneyProvider;
  /** Venues' markets for manual orders (Agents 3-6b); orders themselves go through the engine. */
  readonly venues: readonly VenueAdapter[];
  /** The live look at the managed wallets in view (ADR 0052), in order of preference for each chain. */
  readonly liveHoldings: readonly LiveHoldingsReader[];
  /** Prices at most a minute old for their coins; without CoinGecko, whose budget is small. */
  readonly livePrices: PriceRouter;
  /** Venues' candles for the trade ticket's chart (Agents 3-10c). */
  readonly venueCandles: readonly VenueCandles[];
  /**
   * The history of the strategies' markets (Agents 4-4): Hyperliquid's own candles and funding, and
   * the same coin's perp on Binance for the years before.
   */
  readonly marketHistory: {
    readonly candles: readonly MarketCandleProvider[];
    readonly funding: readonly FundingHistoryProvider[];
  };
  /** The perp venues of the simulated funding bots (Agents 5-1, ADR 0045): public prices and books. */
  readonly perpQuotes: readonly PerpQuoteProvider[];
  /** What the simulated baskets of coins read (Agents 7, ADR 0048): Hyperliquid, ranked by Binance's funding. */
  readonly coinBaskets: BasketSources;
  /** Transaction history, in order of preference (ADR 0017). */
  readonly history: readonly HistoryProvider[];
  /** Past daily prices, in order of preference (block 4d). */
  readonly priceHistory: readonly PriceHistoryProvider[];
  /** Native balances at past blocks, for the balance check of the history (block 4d). */
  readonly balanceReaders: readonly NativeBalanceReader[];
  /** Yields of DeFi pools and of the chains' own staking, for the yearly return of positions (block 3d). */
  readonly yields: readonly YieldPoolProvider[];
  /** Facts about DeFi protocols (block 3e-2). */
  readonly protocols: readonly ProtocolInfoProvider[];
  /** Deposit pages of the pools of one yield source, the one whose pool ids the provider knows (ADR 0036). */
  readonly poolLinks: { readonly provider: PoolLinkProvider; readonly poolSource: string };
  /** Price candles of the coin charts, in order of preference (ADR 0021). */
  readonly candles: readonly CandleProvider[];
  /** The candle providers worth asking every minute: an exchange's open candle follows the price live. */
  readonly liveCandles: readonly CandleProvider[];
  /** Incentive campaigns paid in tokens (block 3h). */
  readonly campaigns: readonly IncentiveProvider[];
  /** Read-only access to the exchanges, one reader each (Fase 8a). */
  readonly exchangeReaders: ReadonlyMap<ExchangeId, ExchangeReader>;
  /** How each external service's calls are going in this process (admin page, ADR 0031). */
  readonly providerStatus: () => Promise<GateStatus[]>;
  /** Perp accounts of the followed traders and of the candidates (ADR 0032). */
  readonly perpAccounts: PerpAccountReader;
  /** The venue's public ranking of traders, for the discovery (ADR 0032). */
  readonly traderLeaderboard: TraderLeaderboardProvider;
  readonly vaults: VaultListProvider;
  /** Smart money lists of paid providers (Nansen), only with their key. */
  readonly smartTraderLists: readonly SmartTraderListProvider[];
  /**
   * The airdrop inbox (ADR 0037): the curated channel, the language model that reads its posts
   * (undefined without a Google AI key), the public facts about the projects (A3), the venues
   * whose trading counts for a card (A5) and the rewards waiting for the EVM wallets (A6), asked on
   * our EVM networks.
   */
  readonly airdrops: {
    readonly feed: CuratedFeedProvider;
    readonly extractor: AirdropExtractor | undefined;
    readonly facts: ProjectFactsProvider;
    readonly quotes: TokenQuoteProvider;
    readonly venues: readonly VenueActivityProvider[];
    readonly rewards: readonly RewardClaimsProvider[];
    readonly rewardChains: readonly ChainId[];
    /** The points programs public by address (A10). */
    readonly points: readonly AirdropPointsProvider[];
  };
  /** The news (ADR 0066): a reader for each public channel, and the model that sorts the posts (with its key). */
  readonly news: {
    readonly feedOf: (source: string) => CuratedFeedProvider;
    readonly images: NewsImageProvider;
    readonly reader: NewsReader | undefined;
  };
  /** Readers of followed EVM wallets (ADR 0032); undefined without an Alchemy key. */
  readonly followedEvm: FollowedEvmServices | undefined;
  /** The platform's Telegram bot (ADR 0043); undefined without its token. */
  readonly chat: ChatChannel | undefined;
  /**
   * Prices for the wallets of others (ADR 0032): every price source but CoinGecko, whose small
   * monthly budget is kept for the user's own coins (a whale holds hundreds of unknown tokens).
   */
  readonly trackedPrices: PriceRouter;
  /**
   * The market context (ADR 0034): Hyperliquid's figures (read with the positioning), the other
   * public sources, and the daily candles of the regime.
   */
  readonly market: {
    readonly fast: readonly MarketMetricsProvider[];
    readonly hourly: readonly MarketMetricsProvider[];
    readonly candles: CandleProvider;
    /** The liquidation streams kept open (SM-2h, ADR 0035). */
    readonly liquidations: readonly LiquidationStream[];
  };
}

function gatePolicies(config: WorkerConfig): Record<string, GatePolicy> {
  return {
    // A daily budget, so that no day spends the month (the readers with another provider fall back to it).
    alchemy: {
      ...DEFAULT_GATE_POLICY,
      minIntervalMs: config.alchemyMinIntervalMs,
      ...(config.alchemyCallsPerDay > 0 ? { quota: { perDay: config.alchemyCallsPerDay } } : {}),
    },
    drpc: { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    // The live look at the wallets in view (ADR 0052). dRPC's free plan gives 50M units every 30 days
    // (read 2026-12-25), 20 a call: about 83,000 calls a day, of which the live look may use half.
    // Never retried: the next look comes in ten seconds.
    'drpc-live': { ...DEFAULT_GATE_POLICY, minIntervalMs: 100, maxAttempts: 1, quota: { perDay: 40_000 } },
    'solana-live': { ...DEFAULT_GATE_POLICY, minIntervalMs: 150, maxAttempts: 1 },
    zerion: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100, quota: { perDay: config.zerionCallsPerDay } },
    // Helius free tier: 10 requests/s; the public Solana RPC: 100 requests per 10 s per IP.
    helius: { ...DEFAULT_GATE_POLICY, minIntervalMs: 150 },
    'solana-public': { ...DEFAULT_GATE_POLICY, minIntervalMs: 250 },
    // Measured 2026-11-30: mempool.space answers 429 after ~25 quick calls. On 2026-12-05 the admin
    // page showed Blockstream answering 429 to every call at one call each 500 ms (its circuit open)
    // and mempool.space to one call in ten: both slowed down.
    blockstream: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1200 },
    'mempool-space': { ...DEFAULT_GATE_POLICY, minIntervalMs: 2000 },
    // litecoinspace.org (a mempool.space instance): no published limits, kept as gentle as mempool.space.
    litecoinspace: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    // BlockCypher without a key: 3 calls a second and 100 an hour (ADR 0023); the day's budget keeps under it.
    blockcypher: { ...DEFAULT_GATE_POLICY, minIntervalMs: 400, quota: { perDay: 2000 } },
    // Public Cosmos LCDs (ADR 0024): no published limits; a few calls a second at most.
    polkachu: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    'cosmos-directory': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    liquify: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    'liquify-midgard': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // Cronos's explorer: no published limits for the free key; a few calls a second at most.
    'cronos-explorer': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // Etherscan's free key: 100,000 calls a day and 3 a second for every chain together. It refused
    // calls 300 ms apart and, now and then, 400 ms apart (network jitter bunches them): 500 ms, and
    // a refusal is retried after a pause (`isExplorerRateLimit`).
    etherscan: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500, quota: { perDay: 90_000 } },
    // Blockscout PRO's free key: 5 calls a second, 100,000 credits a day at 20 a call (read 2026-12-12).
    // Crypto.org's explorer (Cronos POS history older than the nodes keep): no published limits.
    'crypto-org-explorer': { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    // The Kaspa community's API: no published limits.
    'kaspa-api': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // HTX allows 100 calls every 2 s per user on the account endpoints (Fase 8a).
    htx: { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    // Bybit and OKX account endpoints allow a few calls a second per user (Fase 8a).
    bybit: { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 },
    okx: { ...DEFAULT_GATE_POLICY, minIntervalMs: 250 },
    trongrid: { ...DEFAULT_GATE_POLICY, ...TRONGRID_GATE },
    // Tronscan with a free key: no published limits read; without a key it allows 3 calls a second.
    tronscan: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    // TonAPI without a key: 1 request/s.
    tonapi: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 },
    defillama: { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 },
    'defillama-yields': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    'defillama-protocols': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    'defillama-project-facts': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    // Pacifica: 100 credits a minute per IP, about ten a call (measured 2026-12-10).
    pacifica: { ...DEFAULT_GATE_POLICY, minIntervalMs: 7000 },
    // The managed wallets' accounts and markets there (Agents 8-3 and 8-4) have a budget of credits of
    // their own, so they need not wait for the jobs above. A signed action is posted once: without an
    // answer it may have been taken.
    'pacifica-accounts': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    'pacifica-exchange': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300, maxAttempts: 1 },
    // Imperial's site asks its leaderboard every minute: one call every 2 s is far below that.
    imperial: { ...DEFAULT_GATE_POLICY, minIntervalMs: 2000 },
    // The managed wallets' accounts there (Agents 9-4): 600 calls a minute per IP, shared with the engine.
    'imperial-accounts': { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 },
    // One call per pool, about a hundred an hour.
    'defillama-pool-links': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    binance: { ...DEFAULT_GATE_POLICY, ...BINANCE_GATE },
    // Binance's futures statistics: 1000 calls every 5 minutes per IP; 20 an hour are used.
    'binance-futures': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // Deribit, alternative.me, DefiLlama's stablecoins and Polymarket: public, a few calls an hour.
    deribit: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    'alternative-me': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    // CoinGecko without a key (the keyed budget is kept for prices): one call an hour.
    'coingecko-public': { ...DEFAULT_GATE_POLICY, minIntervalMs: 2000 },
    'defillama-stablecoins': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    // DeFi as a whole (ADR 0034): about fifty calls a day.
    'defillama-market': { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    polymarket: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    // Funding and open interest on the other venues (SM-2h): public, one to a few calls an hour each,
    // apart from the exchanges' own gates (the accounts read with keys).
    'okx-public': { ...DEFAULT_GATE_POLICY, minIntervalMs: 250 },
    bitget: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    gate: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    aster: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    dydx: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    lighter: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // Extended: 1000 calls a minute per IP.
    extended: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // Arch states no limit for its public prices (ADR 0047).
    arch: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // The managed wallets' accounts there (Agents 9-6a), apart from the prices so they never wait for them;
    // its chain's public node and its bridge state no limit, its explorer answers slowly.
    'arch-accounts': { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    'arch-rpc': { ...DEFAULT_GATE_POLICY, minIntervalMs: 50 },
    'arch-bridge': { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 },
    'arch-explorer': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // Imperial's public prices: 600 calls a minute per IP.
    'imperial-perps': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // The Coinbase premium: four public calls an hour (Coinbase's tickers and Binance's spot prices).
    'coinbase-public': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    merkl: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    coingecko: { ...DEFAULT_GATE_POLICY, minIntervalMs: 2100, quota: { perMonth: config.coingeckoCallsPerMonth } },
    // Nansen's free plan: 10 credits a day, the two lists of 5 (ADR 0032). No retries: a retried
    // call may be charged again.
    nansen: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000, maxAttempts: 1, quota: { perDay: 2 } },
    // The channel's public preview (ADR 0037): a few pages every 30 minutes, gently.
    telegram: { ...DEFAULT_GATE_POLICY, minIntervalMs: 2000 },
    // Swap routes (Agents 3-8): KyberSwap's free API allows a few calls a second, Velora about one
    // without a key; Jupiter half a call a second without a key, one with the portal's free key.
    kyberswap: { ...DEFAULT_GATE_POLICY, minIntervalMs: 400 },
    velora: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 },
    // Kamino's public API (ADR 0046): no key and no stated limit, one call per wallet and snapshot.
    kamino: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    // Solana's DEXs (ADR 0046), no key: Meteora allows 30 calls a second, Orca and Raydium state no limit.
    meteora: { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    orca: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    raydium: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    jupiter: { ...DEFAULT_GATE_POLICY, minIntervalMs: config.keys.jupiter ? 1100 : 2100 },
    // The comparison of the swap services (ADR 0056), a round an hour: Relay allows 50 quotes a minute;
    // the others state no limit we get near. FixedFloat is one file a round.
    'near-intents': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    relay: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1300 },
    // On their own, so that a quote refused or slowed down never hides where a swap stands.
    'near-intents-status': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    'relay-status': { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    // A public node, asked only while the operator looks at our fees.
    'near-rpc': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    chainflip: { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    // A public node (ADR 0068), and who registers the swaps: asked again, it would only make the user wait more.
    thorchain: { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    'thorchain-status': { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 },
    'thorchain-memoless': { ...DEFAULT_GATE_POLICY, minIntervalMs: 200, maxAttempts: 1 },
    // Routes we would sign (ADR 0063), without a key: neither states a limit.
    across: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    mayan: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    exolix: { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 },
    fixedfloat: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    kraken: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 },
    // Gemini's free tier: about 10 requests a minute; the day's budget stays well under its daily cap.
    gemini: { ...DEFAULT_GATE_POLICY, minIntervalMs: 6500, quota: { perDay: 500 } },
  };
}

/** Zerion's balances and positions share its budget and the readings kept from it. */
function zerionOptions(ctx: BuildContext, apiKey: string): ZerionOptions {
  return { apiKey, http: ctx.http('zerion'), clock: ctx.clock, readings: ctx.readings };
}

function evmAdapters(ctx: BuildContext): FamilyAdapters {
  const { keys } = ctx.config;
  const rpc: { id: string; service: string; url: RpcUrlResolver }[] = [];
  if (keys.alchemy) rpc.push({ id: 'alchemy-rpc', service: 'alchemy', url: alchemyRpcUrl(keys.alchemy) });
  if (keys.drpc) rpc.push({ id: 'drpc', service: 'drpc', url: drpcUrl(keys.drpc) });
  const options = (r: (typeof rpc)[number]) => ({
    id: r.id,
    http: ctx.http(r.service, { rpc: true }),
    url: r.url,
    clock: ctx.clock,
  });
  const balances: BalanceProvider[] = rpc.map((r) => new EvmRpcBalances({ ...options(r), tokenHints: ctx.tokenHints }));
  if (keys.alchemy) {
    balances.push(new AlchemyPortfolioBalances({ apiKey: keys.alchemy, http: ctx.http('alchemy'), clock: ctx.clock }));
  }
  if (keys.zerion) {
    balances.push(new ZerionBalances(zerionOptions(ctx, keys.zerion)));
  }
  return { balances, activity: rpc.map((r) => new EvmRpcActivity(options(r))) };
}

/**
 * Transfers and calls of managed wallets (Agents 2, 3-8): Alchemy then dRPC for EVM, Helius then the
 * public RPC for Solana.
 */
function transferProviders(ctx: BuildContext): (TransferProvider & ChainCallProvider & TransactionCostReader)[] {
  const { keys } = ctx.config;
  const providers: (TransferProvider & ChainCallProvider & TransactionCostReader)[] = [];
  const evm = (id: string, service: string, url: RpcUrlResolver) =>
    new EvmTransfers({ id, http: ctx.http(service, { rpc: true }), url, clock: ctx.clock });
  if (keys.alchemy) providers.push(evm('alchemy-rpc', 'alchemy', alchemyRpcUrl(keys.alchemy)));
  if (keys.drpc) providers.push(evm('drpc', 'drpc', drpcUrl(keys.drpc)));
  const solana = (id: string, service: string, url: string) =>
    new SolanaTransfers({ id, http: ctx.http(service, { rpc: true, precise: true }), url, clock: ctx.clock });
  if (keys.helius) providers.push(solana('helius-rpc', 'helius', heliusRpcUrl(keys.helius)));
  providers.push(solana('solana-rpc', 'solana-public', SOLANA_PUBLIC_RPC));
  return providers;
}

/** The token accounts of the addresses we use once (plan S-3h): the same nodes as the transfers of Solana. */
function tokenAccountProviders(ctx: BuildContext): TokenAccountProvider[] {
  const { helius } = ctx.config.keys;
  const solana = (id: string, service: string, url: string) =>
    new SolanaTokenAccounts({ id, http: ctx.http(service, { rpc: true, precise: true }), url, clock: ctx.clock });
  return [
    ...(helius === undefined ? [] : [solana('helius-rpc', 'helius', heliusRpcUrl(helius))]),
    solana('solana-rpc', 'solana-public', SOLANA_PUBLIC_RPC),
  ];
}

/** A look that takes longer is worth less than the next one. */
const LIVE_TIMEOUT_MS = 8000;

/**
 * The live look at the managed wallets in view (ADR 0052): dRPC for EVM, so that Alchemy's daily
 * budget stays with the snapshots (Alchemy only where dRPC has no key); the public RPC for Solana,
 * then Helius.
 */
function liveHoldingsReaders(ctx: BuildContext): LiveHoldingsReader[] {
  const { alchemy, drpc, helius } = ctx.config.keys;
  const readers: LiveHoldingsReader[] = [];
  const evm = (id: string, service: string, url: RpcUrlResolver) =>
    new EvmLiveHoldings({ id, http: ctx.http(service, { rpc: true, timeoutMs: LIVE_TIMEOUT_MS }), url });
  if (drpc) readers.push(evm('drpc-live', 'drpc-live', drpcUrl(drpc)));
  else if (alchemy) readers.push(evm('alchemy-live', 'alchemy', alchemyRpcUrl(alchemy)));
  const solana = (id: string, service: string, url: string) =>
    new SolanaLiveHoldings({
      id,
      http: ctx.http(service, { rpc: true, precise: true, timeoutMs: LIVE_TIMEOUT_MS }),
      url,
    });
  readers.push(solana('solana-live', 'solana-live', SOLANA_PUBLIC_RPC));
  if (helius) readers.push(solana('helius-live', 'helius', heliusRpcUrl(helius)));
  return readers;
}

/** Swap routes (Agents 3-8): no key needed but Jupiter's optional one; no fee taken by any. */
function swapRoutes(ctx: BuildContext): SwapRouteProvider[] {
  const { clock } = ctx;
  return [
    new KyberSwapRoutes({
      http: ctx.http('kyberswap', { answered: KYBERSWAP_ANSWERED_STATUSES }),
      clientId: 'defigents',
      clock,
    }),
    new VeloraRoutes({ http: ctx.http('velora', { answered: VELORA_ANSWERED_STATUSES }), clock }),
    new JupiterRoutes({
      http: ctx.http('jupiter', { answered: JUPITER_ANSWERED_STATUSES }),
      apiKey: ctx.config.keys.jupiter,
      clock,
    }),
  ];
}

/**
 * The candidates for the real swaps with a deposit address (ADR 0056, section 6), for the coins of the comparison
 * and of `coins`. Relay refuses without a key.
 */
function depositSwapQuoters(ctx: BuildContext, coins?: SwapCoinBook): DepositSwapQuoter[] {
  const { clock } = ctx;
  const { nearIntents, relay } = ctx.config.keys;
  return [
    new NearIntentsQuotes({
      http: ctx.http('near-intents', { answered: NEAR_INTENTS_ANSWERED_STATUSES }),
      apiKey: nearIntents,
      feeRecipient: QUOTE_FEE_ACCOUNTS.nearIntents,
      names: coins?.listedBy('near-intents'),
      clock,
    }),
    ...(relay === undefined
      ? []
      : [
          new RelayQuotes({
            http: ctx.http('relay', { answered: RELAY_ANSWERED_STATUSES }),
            apiKey: relay,
            feeRecipient: QUOTE_FEE_ACCOUNTS.relay,
            names: coins?.listedBy('relay'),
            takes: coins?.takenBy('relay'),
            clock,
          }),
        ]),
    new ChainflipQuotes({ http: ctx.http('chainflip', { answered: CHAINFLIP_ANSWERED_STATUSES }), clock }),
    new ThorchainQuotes({ http: ctx.http('thorchain', { answered: THORCHAIN_ANSWERED_STATUSES }), clock }),
  ];
}

/** What a unit of gas costs on an EVM network now; undefined without the key of its nodes. */
function networkGasPrice(ctx: BuildContext): ((chain: ChainId) => Promise<bigint>) | undefined {
  const { alchemy } = ctx.config.keys;
  if (alchemy === undefined) return undefined;
  return evmGasPrice(ctx.http('alchemy', { rpc: true }), alchemyRpcUrl(alchemy));
}

/** What a swap through an address of ours costs on its network, in whatever coin is bought. */
function ownSwapCosts(
  ctx: BuildContext,
  coins: SwapCoinBook,
  prices: OwnSwapReads['prices'],
): OwnSwapCosts | undefined {
  const gasPrice = networkGasPrice(ctx);
  if (gasPrice === undefined) return undefined;
  const { clock } = ctx;
  const accounts = tokenAccountProviders(ctx);
  return {
    gas: (chain) => ownSwapGas(chain, { gasPrice, rents: rentsOf(accounts) }),
    opening: (chain, asset, owner) => fromAny(accounts, chain, (p) => p.openingCost({ chain, asset, owner })),
    costs: new MarketNetworkCosts({
      gasPrice,
      prices,
      now: () => clock.now(),
      coin: (asset) => coins.coin(asset),
    }),
  };
}

type OwnSwapReads = Omit<OwnSwapJobDeps, 'routes' | 'transfers' | 'onLowGas'>;

/** What a swap through an address of ours reads (ADR 0063); undefined where the price of gas is not known. */
function ownSwapReads(
  ctx: BuildContext,
  coins: SwapCoinBook,
  prices: OwnSwapReads['prices'],
): OwnSwapReads | undefined {
  const gasPrice = networkGasPrice(ctx);
  if (gasPrice === undefined) return undefined;
  return {
    readers: liveHoldingsReaders(ctx),
    accounts: tokenAccountProviders(ctx),
    gasPrice,
    prices,
    coin: (asset) => coins.coin(asset),
  };
}

/**
 * The same swaps signed by us, from an address of ours (ADR 0063). On one network the routes Agents uses; between networks the bridges, whose gas we must know to compare them. `own`: what
 * a swap that can be opened really needs; the hourly comparison, which has no address, goes by an estimate.
 */
function signedRouteQuoters(ctx: BuildContext, own?: OwnSwapCosts): DepositSwapQuoter[] {
  const { clock } = ctx;
  const now = (): number => clock.now();
  const gasPrice = networkGasPrice(ctx);
  const oneNetwork = swapRoutes(ctx).map((route) => new DirectSwapQuotes({ id: route.id, routes: [route], now, own }));
  if (gasPrice === undefined) return oneNetwork;
  const costs = new MarketNetworkCosts({ gasPrice, prices: krakenPrices(ctx), now });
  const bridges = [
    new AcrossRoutes({ http: ctx.http('across', { answered: ACROSS_ANSWERED_STATUSES }), clock }),
    new MayanRoutes({ http: ctx.http('mayan', { answered: MAYAN_ANSWERED_STATUSES }), clock }),
  ];
  return [...oneNetwork, ...bridges.map((routes) => new SignedRouteQuotes({ routes, costs }))];
}

/** Where a swap can be opened. No account for our fee: opening one never asks for it (ADR 0056, section 7). */
function depositSwapOpeners(ctx: BuildContext, coins: SwapCoinBook): DepositSwapOpener[] {
  const { clock } = ctx;
  const { nearIntents, relay } = ctx.config.keys;
  return [
    ...(nearIntents === undefined
      ? []
      : [
          new NearIntentsSwaps({
            http: ctx.http('near-intents', { answered: NEAR_INTENTS_ANSWERED_STATUSES }),
            apiKey: nearIntents,
            names: coins.listedBy('near-intents'),
            clock,
          }),
        ]),
    ...(relay === undefined
      ? []
      : [
          new RelaySwaps({
            http: ctx.http('relay', { answered: RELAY_ANSWERED_STATUSES }),
            apiKey: relay,
            names: coins.listedBy('relay'),
            takes: coins.takenBy('relay'),
            clock,
          }),
        ]),
    new ThorchainSwaps({
      http: ctx.http('thorchain', { answered: THORCHAIN_ANSWERED_STATUSES }),
      memoless: ctx.http('thorchain-memoless', { answered: THORCHAIN_MEMOLESS_ANSWERED_STATUSES }),
      clock,
    }),
  ];
}

/** Where our fee waits for us to withdraw it. Both are public: neither needs a key. */
function swapFeeHolders(ctx: BuildContext): SwapFeeHolder[] {
  return [
    new NearIntentsFees({ http: ctx.http('near-intents-status'), rpc: ctx.http('near-rpc', { rpc: true }) }),
    new RelayFees({ http: ctx.http('relay-status') }),
  ];
}

/** Who tells where an opened swap stands: the services a swap can be opened on. */
function depositSwapFollowers(ctx: BuildContext, coins: SwapCoinBook): DepositSwapFollower[] {
  const { nearIntents, relay } = ctx.config.keys;
  // Its answered statuses are left out: a refusal here is an outage, never a swap that is not there.
  return [
    new NearIntentsStatus({
      http: ctx.http('near-intents-status'),
      apiKey: nearIntents,
      names: coins.knownTo('near-intents'),
    }),
    ...(relay === undefined
      ? []
      : [new RelayStatus({ http: ctx.http('relay-status'), apiKey: relay, names: coins.knownTo('relay') })]),
    // What it answers so is a registration it no longer has, not a swap it lost.
    new ThorchainStatus({ http: ctx.http('thorchain-status', { answered: THORCHAIN_ANSWERED_STATUSES }) }),
  ];
}

/** The lists of the coins they swap, and who finds other tokens. Relay's is some MB. */
function swapCoinSources(ctx: BuildContext): SwapCoinSources & { readonly finder: SwapCoinFinder | undefined } {
  const { clock } = ctx;
  const apiKey = ctx.config.keys.relay;
  const relay = new RelayCoins({
    http: ctx.http('relay-coins', { timeoutMs: 30_000 }),
    apiKey,
    clock,
    quoterOf: (names) =>
      new RelayQuotes({ http: ctx.http('relay', { answered: RELAY_ANSWERED_STATUSES }), apiKey, names, clock }),
  });
  const nearIntents = new NearIntentsCoins({
    http: ctx.http('near-intents-coins', { timeoutMs: 30_000 }),
    // Its own gate: these are some hundreds of questions, and the user's quotes must not wait behind them.
    quoterOf: (names) =>
      new NearIntentsQuotes({
        http: ctx.http('near-intents-trials', { answered: NEAR_INTENTS_ANSWERED_STATUSES }),
        apiKey: ctx.config.keys.nearIntents,
        names,
        clock,
      }),
  });
  const thorchain = new ThorchainCoins({ http: ctx.http('thorchain-status') });
  // Relay needs a key for every quote: without it, none of its coins could be swapped.
  if (apiKey === undefined) return { listers: [nearIntents, thorchain], logos: relay, finder: undefined };
  return { listers: [nearIntents, relay, thorchain], logos: relay, finder: relay };
}

const krakenPrices = (ctx: BuildContext): KrakenPrices =>
  new KrakenPrices({ http: ctx.http('kraken', { rateLimit: isKrakenRateLimit }), clock: ctx.clock });

/**
 * The services and routes whose quotes are compared (ADR 0056 and 0063), only when asked for and with both keys:
 * without them NEAR Intents costs more than it would and Relay refuses, so the comparison would be wrong.
 */
function swapComparison(ctx: BuildContext): SwapComparison | undefined {
  const { clock } = ctx;
  const { nearIntents, relay } = ctx.config.keys;
  if (!ctx.config.swapQuotes) return undefined;
  if (nearIntents === undefined || relay === undefined) {
    log.warn('swap comparison off: it needs INTENTS_API_KEY and RELAY_API_KEY');
    return undefined;
  }
  return {
    quoters: [
      ...depositSwapQuoters(ctx),
      new ExolixQuotes({ http: ctx.http('exolix', { answered: EXOLIX_ANSWERED_STATUSES }), clock }),
      // About 1 MB.
      new FixedFloatQuotes({ http: ctx.http('fixedfloat', { timeoutMs: 30_000 }), clock }),
      ...signedRouteQuoters(ctx),
      // The best of our routes on one network, as the first week compared it: to remove once S-1c has read that week.
      new DirectSwapQuotes({ routes: swapRoutes(ctx), now: () => clock.now() }),
    ],
    prices: krakenPrices(ctx),
    addresses: QUOTE_ADDRESSES,
  };
}

function solanaAdapters(ctx: BuildContext): FamilyAdapters {
  const key = ctx.config.keys.helius;
  const rpc = [{ id: 'solana-rpc', service: 'solana-public', url: SOLANA_PUBLIC_RPC }];
  if (key) rpc.unshift({ id: 'helius-rpc', service: 'helius', url: heliusRpcUrl(key) });
  const options = (r: (typeof rpc)[number]) => ({
    id: r.id,
    http: ctx.http(r.service, { rpc: true, precise: true }),
    url: r.url,
    clock: ctx.clock,
  });
  const balances: BalanceProvider[] = rpc.map((r) => new SolanaRpcBalances(options(r)));
  // Stake accounts (ADR 0026) from the first RPC: counted in the SOL balance and shown in Earn.
  const first = rpc[0];
  const stakes = first ? new SolanaStakes(ctx.http(first.service, { rpc: true, precise: true }), first.url) : undefined;
  const accounts = first
    ? new SolanaAccounts({
        http: ctx.http(first.service, { rpc: true, precise: true }),
        url: first.url,
        clock: ctx.clock,
      })
    : undefined;
  if (key) {
    const http = ctx.http('helius', { rpc: true, precise: true });
    balances.push(new HeliusDasBalances({ apiKey: key, http, clock: ctx.clock, stakes }));
  }
  return {
    balances,
    activity: rpc.map((r) => new SolanaRpcActivity(options(r))),
    positions: [
      ...(stakes ? [new SolanaPositions({ id: 'solana-stake', stakes })] : []),
      // DeFi on Solana (ADR 0046): Zerion does not read it, the protocols' own APIs do.
      new KaminoPositions({ http: ctx.http('kamino'), clock: ctx.clock }),
      new JupiterLendPositions({ http: ctx.http('jupiter'), apiKey: ctx.config.keys.jupiter, clock: ctx.clock }),
      new MeteoraPositions({ http: ctx.http('meteora'), clock: ctx.clock }),
      // Orca and Raydium have no list of what a wallet has: it is found on the chain.
      ...(accounts
        ? [
            new OrcaPositions({ accounts, http: ctx.http('orca'), clock: ctx.clock }),
            new RaydiumPositions({ accounts, http: ctx.http('raydium'), clock: ctx.clock }),
          ]
        : []),
    ],
    // The staking rate from the chain's figures, on the public RPC (an hourly read of every validator).
    yields: [
      new SolanaStakingYields({
        http: ctx.http('solana-public', { rpc: true, precise: true }),
        url: SOLANA_PUBLIC_RPC,
        nativePrice: ctx.nativePrice,
      }),
    ],
  };
}

/** The user's own node first (if configured), then the public ones; one gate per node. */
function grapheneAdapters(ctx: BuildContext): FamilyAdapters {
  const own: Record<string, string | undefined> = { steem: ctx.config.nodes.steem, hive: ctx.config.nodes.hive };
  const out: Required<FamilyAdapters> = {
    balances: [],
    activity: [],
    directories: [],
    history: [],
    prices: [],
    priceHistory: [],
    positions: [],
    yields: [],
  };
  const staking: { chain: GrapheneChain; nodes: GrapheneNode[] }[] = [];
  const build = (chain: GrapheneChain): void => {
    const urls = [own[chain.family], ...chain.publicNodes].filter((u): u is string => u !== undefined);
    const nodes = [...new Set(urls)].map(
      (url) => new GrapheneNode(ctx.http(`node:${new URL(url).hostname}`, { rpc: true }), url),
    );
    const options = { id: `${chain.family}-nodes`, chain, nodes, clock: ctx.clock };
    out.balances.push(new GrapheneBalances(options));
    out.activity.push(new GrapheneActivity(options));
    out.directories.push(new GrapheneDirectory(options));
    out.positions.push(new GraphenePositions({ ...options, id: `${chain.family}-positions` }));
    out.history.push(new GrapheneHistory({ id: `${chain.family}-history`, chain, nodes }));
    // Power (VESTS) has no market price: native price times the chain's VESTS ratio (block 3a).
    out.prices.push(new GraphenePowerPrices({ chain, nodes, nativePrice: ctx.nativePrice, clock: ctx.clock }));
    out.priceHistory.push(new GraphenePowerPriceHistory({ chain, nodes, base: ctx.llamaHistory }));
    staking.push({ chain, nodes });
  };
  build(STEEM);
  build(HIVE);
  // Base yield of Power, from each chain's own figures (block 3d).
  out.yields.push(new GrapheneStakingYields({ chains: staking, nativePrice: ctx.nativePrice }));
  return out;
}

/**
 * Esplora operators, Blockstream first; balances and activity of one operator share their scans.
 * History from Blockstream, which tolerates more calls (ADR 0017). Dogecoin from BlockCypher (ADR 0023).
 */
function bitcoinAdapters(ctx: BuildContext): FamilyAdapters {
  const operators = [
    { id: 'blockstream', baseUrl: BLOCKSTREAM_API },
    { id: 'mempool-space', baseUrl: MEMPOOL_SPACE_API },
  ];
  const history = new EsploraHistory({
    id: 'blockstream-history',
    http: ctx.http('blockstream'),
    baseUrl: BLOCKSTREAM_API,
    clock: ctx.clock,
  });
  // Dogecoin, same family (ADR 0023): BlockCypher for balances, activity and history.
  const doge = {
    id: 'blockcypher',
    http: ctx.http('blockcypher', { precise: true }),
    baseUrl: BLOCKCYPHER_DOGE_API,
    memo: new ScanMemo(),
    clock: ctx.clock,
  };
  // Litecoin (ADR 0029): the same Esplora interface at litecoinspace.org, for balances, activity and history.
  const litecoin = {
    id: 'litecoinspace',
    http: ctx.http('litecoinspace'),
    baseUrl: LITECOINSPACE_API,
    memo: new ScanMemo(),
    clock: ctx.clock,
    network: LITECOIN,
  };
  const out: FamilyAdapters = {
    balances: [new EsploraBalances(litecoin)],
    activity: [new EsploraActivity(litecoin)],
    history: [
      history,
      new BlockCypherHistory({ ...doge, id: 'blockcypher-history' }),
      new EsploraHistory({ ...litecoin, id: 'litecoinspace-history' }),
    ],
  };
  for (const operator of operators) {
    const options = { ...operator, http: ctx.http(operator.id), memo: new ScanMemo(), clock: ctx.clock };
    out.balances.push(new EsploraBalances(options));
    out.activity.push(new EsploraActivity(options));
  }
  out.balances.push(new BlockCypherBalances(doge));
  out.activity.push(new BlockCypherActivity(doge));
  return out;
}

/**
 * Cosmos Hub, Cronos POS and THORChain through public LCDs (ADR 0024): balances with staked and
 * bonded coins, staking and bonds as positions, the staking chains' rates and history (Cronos POS's
 * older part from crypto.org's explorer); THORChain's history from Midgard.
 */
function cosmosAdapters(ctx: BuildContext): FamilyAdapters {
  const out = {
    balances: [] as BalanceProvider[],
    activity: [] as ChainActivityProvider[],
    positions: [] as PositionProvider[],
    history: [] as HistoryProvider[],
  };
  // Cronos POS: what the public nodes no longer keep (a few months) comes from crypto.org's explorer.
  const cronosArchive = new CryptoOrgExplorer({ http: ctx.http('crypto-org-explorer'), chain: CRONOS_POS });
  const stakingChains = [
    { name: 'cosmoshub', chain: COSMOS_HUB, endpoints: COSMOS_HUB_LCDS, archive: undefined },
    { name: 'cronospos', chain: CRONOS_POS, endpoints: CRONOS_POS_LCDS, archive: cronosArchive },
  ];
  const staking = stakingChains.flatMap(({ name, chain, endpoints, archive }) =>
    endpoints.map((e) => ({ name, endpoint: e.id, archive, lcd: new CosmosLcd(chain, ctx.http(e.id), e.url) })),
  );
  for (const { name, endpoint, lcd, archive } of staking) {
    const options = { id: `${name}-${endpoint}`, lcd, clock: ctx.clock };
    out.balances.push(new CosmosBalances(options));
    out.activity.push(new CosmosActivity(options));
    out.positions.push(new CosmosPositions(options));
    out.history.push(new CosmosHistory({ id: `${name}-history-${endpoint}`, lcd, archive, clock: ctx.clock }));
  }
  for (const endpoint of THORCHAIN_LCDS) {
    // The node list is large: a longer timeout, and read once an hour for every wallet.
    const http = ctx.http(endpoint.id, { timeoutMs: 60_000 });
    const lcd = new CosmosLcd(THORCHAIN, http, endpoint.url);
    const bonds = new ThorchainBonds({ http, baseUrl: endpoint.url, clock: ctx.clock });
    const options = { id: `thorchain-${endpoint.id}`, lcd, bonds, clock: ctx.clock };
    out.balances.push(new CosmosBalances(options));
    out.activity.push(new CosmosActivity(options));
    out.positions.push(new CosmosPositions(options));
    const midgard = new MidgardApi(ctx.http(THORCHAIN_MIDGARD.id, { timeoutMs: 60_000 }), THORCHAIN_MIDGARD.url);
    out.history.push(new ThorchainHistory({ id: `thorchain-history-${endpoint.id}`, midgard, lcd, clock: ctx.clock }));
  }
  const yields = [new CosmosStakingYields({ lcds: staking.map((h) => h.lcd), nativePrice: ctx.nativePrice })];
  return { ...out, yields };
}

/** Kaspa through the community's public API (ADR 0025). Sompi exceed 2^53: precise integers. */
function kaspaAdapters(ctx: BuildContext): FamilyAdapters {
  const api = new KaspaApi(ctx.http('kaspa-api', { precise: true }), KASPA_API);
  // One scan of an extended key's addresses for balances, activity and history (ADR 0025).
  const options = { id: 'kaspa-api', api, scan: new KaspaScan(api), clock: ctx.clock };
  return {
    balances: [new KaspaBalances(options)],
    activity: [new KaspaActivity(options)],
    history: [new KaspaHistory({ ...options, id: 'kaspa-history' })],
  };
}

/**
 * The worker's share of Hyperliquid's weight on the mainnet: the engine (ADR 0042), on the same
 * address, takes the rest (`ENGINE_HYPERLIQUID_WEIGHT_PER_MINUTE`, 300 by default).
 */
const WORKER_HYPERLIQUID_WEIGHT = HYPERLIQUID_WEIGHT_PER_MINUTE - 300;

/**
 * Hyperliquid, read-only and without a key (ADR 0032): one weight budget for every call of this
 * process, as the venue limits by IP. The leaderboard file is ~40 MB: its own client, a long timeout.
 */
function hyperliquidAdapters(ctx: BuildContext): Pick<
  WorkerServices,
  'perpAccounts' | 'traderLeaderboard' | 'vaults' | 'venueAccounts' | 'venues' | 'venueCandles'
> & {
  market: MarketMetricsProvider;
  history: WorkerServices['marketHistory'];
  perps: PerpQuoteProvider;
  basket: Omit<BasketSources, 'signal'>;
} {
  const api = new HyperliquidApi({
    info: ctx.http('hyperliquid'),
    stats: ctx.http('hyperliquid-stats', { timeoutMs: 120_000 }),
    budget: new WeightBudget(WORKER_HYPERLIQUID_WEIGHT, ctx.clock),
  });
  // The testnet is another host with its own limits: its own budget.
  const testnet = new HyperliquidApi({
    info: ctx.http('hyperliquid-testnet'),
    stats: ctx.http('hyperliquid-stats', { timeoutMs: 120_000 }),
    budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE, ctx.clock),
    network: 'testnet',
  });
  const exchange = (network: 'mainnet' | 'testnet'): HyperliquidExchange =>
    new HyperliquidExchange({ http: ctx.http(`hyperliquid-exchange-${network}`), network });
  const accounts = (network: 'mainnet' | 'testnet', reads: HyperliquidApi): HyperliquidVenueAccounts =>
    new HyperliquidVenueAccounts({
      id: `hyperliquid-accounts-${network}`,
      network,
      api: reads,
      exchange: exchange(network),
    });
  // Read only here (markets and marks for manual orders): the engine sends the orders.
  const venue = (network: 'mainnet' | 'testnet', reads: HyperliquidApi): HyperliquidVenue =>
    new HyperliquidVenue({ id: `hyperliquid-venue-${network}`, network, api: reads, exchange: exchange(network) });
  const candles = new HyperliquidCandles({ id: 'hyperliquid-history', network: 'mainnet', api });
  const funding = new HyperliquidFundingHistory({ id: 'hyperliquid-funding', api });
  return {
    perpAccounts: new HyperliquidAccounts({ id: 'hyperliquid', api, clock: ctx.clock }),
    traderLeaderboard: new HyperliquidLeaderboard({ id: 'hyperliquid-leaderboard', api }),
    vaults: new HyperliquidVaults({ id: 'hyperliquid-vaults', api }),
    market: new HyperliquidMarket({ id: 'hyperliquid-market', api, clock: ctx.clock }),
    venueAccounts: [accounts('mainnet', api), accounts('testnet', testnet)],
    venues: [venue('mainnet', api), venue('testnet', testnet)],
    venueCandles: [
      new HyperliquidCandles({ id: 'hyperliquid-candles-mainnet', network: 'mainnet', api }),
      new HyperliquidCandles({ id: 'hyperliquid-candles-testnet', network: 'testnet', api: testnet }),
    ],
    history: { candles: [candles], funding: [funding] },
    perps: new HyperliquidPerps({ api }),
    basket: { perps: new HyperliquidPerps({ api, everyMarket: true }), candles, paid: funding },
  };
}

/**
 * Pacifica gives each address a hundred credits a minute, and the engine reads from the same one:
 * enough here for an account and its prices in view, and a few charts.
 */
const WORKER_PACIFICA_CREDITS = 50;

/**
 * Pacifica for the managed wallets: their accounts (Agents 8-3), the markets and candles of the
 * ticket (Agents 8-4). The testnet is another host, and only development uses it: it shares the
 * gates and the credits.
 */
function pacificaAdapters(ctx: BuildContext): Pick<WorkerServices, 'venueAccounts' | 'venues' | 'venueCandles'> {
  const http = ctx.http('pacifica-accounts', { answered: PACIFICA_READ_STATUSES });
  const posts = ctx.http('pacifica-exchange', { answered: PACIFICA_REFUSAL_STATUSES, timeoutMs: 15_000 });
  const budget = new WeightBudget(WORKER_PACIFICA_CREDITS, ctx.clock);
  const networks = (['mainnet', 'testnet'] as const).map((network) => {
    const reads = { http, network, budget };
    const api = new PacificaApi({ ...reads, clock: ctx.clock });
    const exchange = new PacificaExchange({ http: posts, network });
    return {
      accounts: new PacificaVenueAccounts({ id: `pacifica-accounts-${network}`, network, api, exchange }),
      // Read only here (markets and marks for manual orders): the engine sends the orders.
      venue: new PacificaPerpVenue({
        id: `pacifica-venue-${network}`,
        network,
        api,
        orders: new PacificaOrdersApi(reads),
        exchange,
        clock: ctx.clock,
      }),
      candles: new PacificaCandles({ id: `pacifica-candles-${network}`, network, api }),
    };
  });
  return {
    venueAccounts: networks.map((n) => n.accounts),
    venues: networks.map((n) => n.venue),
    venueCandles: networks.map((n) => n.candles),
  };
}

/**
 * Imperial for the managed wallets (Agents 9-4, ADR 0057): their accounts, the markets of the ticket
 * and the transactions that move their money. It has no testnet and no candles: the charts are the
 * ones of the same coins on Hyperliquid.
 */
function imperialAdapters(
  ctx: BuildContext,
  charts: readonly VenueCandles[],
): Pick<WorkerServices, 'venueAccounts' | 'venues' | 'venueCandles' | 'venueCalls'> {
  const { helius } = ctx.config.keys;
  const [service, url] = helius ? ['helius', heliusRpcUrl(helius)] : ['solana-public', SOLANA_PUBLIC_RPC];
  const { clock } = ctx;
  const api = new ImperialApi({ http: ctx.http('imperial-accounts', { answered: IMPERIAL_READ_STATUSES }), clock });
  const chain = new ImperialChain(
    new SolanaAccounts({ http: ctx.http(service, { rpc: true, precise: true }), url, clock }),
  );
  // Only the engine sends orders: this one is never asked to.
  const exchange = new ImperialExchange({
    http: ctx.http('imperial-accounts', { answered: IMPERIAL_REFUSAL_STATUSES }),
    clock,
  });
  const source = charts.find((c) => c.network === 'mainnet');
  return {
    venueAccounts: [new ImperialVenueAccounts({ id: 'imperial-accounts', api, chain })],
    venues: [new ImperialVenue({ id: 'imperial-venue', api, chain, exchange, clock })],
    venueCandles: source ? [new ImperialCandles({ id: 'imperial-candles', source })] : [],
    venueCalls: [new ImperialCalls(chain)],
  };
}

/**
 * Arch for the managed wallets (Agents 9-6, ADR 0060): their money, their account, the markets and the
 * candles. It has no testnet of its own to use. The orders are the engine's to send.
 */
function archAdapters(ctx: BuildContext) {
  const { clock } = ctx;
  const exchange = new ArchExchange(ctx.http('arch-accounts', { answered: ARCH_ANSWERED_STATUSES, precise: true }));
  const money = new ArchMoneyService({
    id: 'arch-money',
    exchange,
    chain: new ArchChain({ http: ctx.http('arch-rpc', { rpc: true, precise: true }), clock }),
    bridge: new ArchBridge(ctx.http('arch-bridge', { answered: ARCH_BRIDGE_ANSWERED_STATUSES })),
  });
  const explorer = new ArchExplorer(ctx.http('arch-explorer'));
  const markets = new ArchMarkets(exchange, clock);
  const orders = new ArchOrders(ctx.http('arch-accounts', { answered: ARCH_ANSWERED_STATUSES, precise: true }));
  return {
    arch: money,
    venueAccounts: [new ArchVenueAccounts({ id: 'arch-accounts', exchange, markets, money, explorer })],
    venues: [new ArchVenue({ id: 'arch-venue', exchange, markets, orders })],
    venueCandles: [new ArchCandles({ id: 'arch-candles', exchange, markets })],
  };
}

/**
 * Public market context without a key (ADR 0034), read every hour; the venue-wide lists (SM-2h) kept
 * to the coins Hyperliquid describes and to the ones held in a trial.
 */
function marketSources(ctx: BuildContext, perps: PerpVenues, hyperliquid: PerpQuoteProvider): MarketMetricsProvider[] {
  return [
    new BinanceFutures({ http: ctx.http('binance-futures') }),
    new BybitAccountRatio({ http: ctx.http('bybit') }),
    new DeribitVolatility({ http: ctx.http('deribit'), clock: ctx.clock }),
    new FearGreedIndex({ http: ctx.http('alternative-me') }),
    new CoinGeckoGlobal({ http: ctx.http('coingecko-public') }),
    new DefiLlamaStablecoins({ http: ctx.http('defillama-stablecoins', { timeoutMs: 60_000 }) }),
    new DefiLlamaStablecoinChains({ http: ctx.http('defillama-stablecoins', { timeoutMs: 60_000 }), clock: ctx.clock }),
    new DefiLlamaTvl({ http: ctx.http('defillama-market', { timeoutMs: 60_000 }) }),
    new DefiLlamaTvlChains({ http: ctx.http('defillama-market', { timeoutMs: 60_000 }), clock: ctx.clock }),
    new DefiLlamaDexVolume({ http: ctx.http('defillama-market', { timeoutMs: 60_000 }), clock: ctx.clock }),
    new DefiLlamaHacks({ http: ctx.http('defillama-market', { timeoutMs: 60_000 }), clock: ctx.clock }),
    new PolymarketFed({ http: ctx.http('polymarket'), clock: ctx.clock }),
    new BinanceOpenInterest({ http: ctx.http('binance-futures') }),
    new BybitOpenInterest({ http: ctx.http('bybit', { timeoutMs: 30_000 }) }),
    new OkxMarket({ http: ctx.http('okx-public') }),
    new BitgetMarket({ http: ctx.http('bitget', { timeoutMs: 30_000 }) }),
    new GateMarket({ http: ctx.http('gate', { timeoutMs: 60_000 }), clock: ctx.clock }),
    new AsterFunding({ http: ctx.http('aster', { timeoutMs: 30_000 }) }),
    new DydxMarket({ http: ctx.http('dydx', { timeoutMs: 30_000 }), clock: ctx.clock }),
    new LighterFunding({ http: ctx.http('lighter'), clock: ctx.clock }),
    // Its own reading has only the most traded coins: this one adds the coins held in a trial.
    new PerpFunding(hyperliquid, ctx.clock),
    new PerpFunding(perps.pacifica, ctx.clock),
    new PerpFunding(perps.extended, ctx.clock),
    new PerpFunding(perps.arch, ctx.clock),
    new PerpFunding(perps.imperial, ctx.clock),
    new CoinbasePremium({ http: ctx.http('coinbase-public') }),
    new DeribitOptionsBook({ http: ctx.http('deribit', { timeoutMs: 60_000 }) }),
  ];
}

interface PerpVenues {
  readonly pacifica: PerpQuoteProvider;
  readonly extended: PerpQuoteProvider;
  readonly lighter: PerpQuoteProvider;
  readonly aster: PerpQuoteProvider;
  readonly arch: PerpQuoteProvider;
  readonly imperial: PerpQuoteProvider;
}

/** The perp venues other than Hyperliquid read without a key (Agents 5-1, ADR 0045). */
function perpVenues(ctx: BuildContext): PerpVenues {
  return {
    pacifica: new PacificaPerps({ http: ctx.http('pacifica') }),
    extended: new ExtendedPerps({ http: ctx.http('extended') }),
    lighter: new LighterPerps({ http: ctx.http('lighter', { timeoutMs: 30_000 }) }),
    aster: new AsterPerps({ http: ctx.http('aster', { timeoutMs: 30_000 }) }),
    arch: new ArchPerps({ http: ctx.http('arch') }),
    imperial: new ImperialPerps({ http: ctx.http('imperial-perps') }),
  };
}

/** The liquidation streams (SM-2h, ADR 0035): connections and closures in the log. */
function liquidationStreams(ctx: BuildContext): LiquidationStream[] {
  const onEvent = (event: 'open' | 'close' | 'error', details: Record<string, unknown>): void => {
    if (event === 'error') log.warn('liquidation stream error', details);
    else log.info(`liquidation stream ${event}`, details);
  };
  return [
    new BinanceLiquidations({ onEvent }),
    new BybitLiquidations({ http: ctx.http('bybit', { timeoutMs: 30_000 }), onEvent }),
    new OkxLiquidations({ http: ctx.http('okx-public', { timeoutMs: 30_000 }), onEvent }),
  ];
}

/** Nansen's smart money lists in the discovery (ADR 0032), only with its key. */
function smartTraderLists(ctx: BuildContext): SmartTraderListProvider[] {
  const key = ctx.config.keys.nansen;
  if (!key) return [];
  return [
    new NansenSmartTraders({
      id: 'nansen',
      apiKey: key,
      http: ctx.http('nansen', { timeoutMs: 60_000 }),
      clock: ctx.clock,
    }),
  ];
}

/** A news source is `telegram:<channel>` (ADR 0066); the same model as the airdrops sorts the posts. */
function newsServices(ctx: BuildContext): WorkerServices['news'] {
  const key = ctx.config.keys.googleAi;
  const http = ctx.http('telegram', { timeoutMs: 30_000 });
  return {
    feedOf: (source) => new TelegramChannelFeed({ channel: source.replace(/^telegram:/, ''), http }),
    // Their own gate: a picture that does not load must not stop the reading of the channels.
    images: new TelegramImages({ http: ctx.http('telegram-images', { timeoutMs: 20_000 }) }),
    reader: key ? new GeminiNewsReader({ apiKey: key, http: ctx.http('gemini', { timeoutMs: 60_000 }) }) : undefined,
  };
}

/** The curated airdrop channel (ADR 0037), and the free language model only with its key. */
const AIRDROP_CHANNEL = 'tavernacacciatori';

function airdropServices(ctx: BuildContext): WorkerServices['airdrops'] {
  const key = ctx.config.keys.googleAi;
  return {
    feed: new TelegramChannelFeed({ channel: AIRDROP_CHANNEL, http: ctx.http('telegram', { timeoutMs: 30_000 }) }),
    extractor: key
      ? new GeminiAirdropExtractor({ apiKey: key, http: ctx.http('gemini', { timeoutMs: 60_000 }) })
      : undefined,
    // A big project's answer is several megabytes (its whole TVL history by chain).
    facts: new DefiLlamaProjectFacts({ http: ctx.http('defillama-project-facts', { timeoutMs: 60_000 }) }),
    quotes: new DefiLlamaTokenQuotes({ http: ctx.http('defillama') }),
    venues: [new PacificaVenue({ http: ctx.http('pacifica') })],
    rewards: [new MerklRewards({ http: ctx.http('merkl') })],
    rewardChains: EVM_CHAINS.map((c) => c.chainId),
    // Points as integers of millionths: exact (ADR 0009).
    points: [new ImperialPoints({ http: ctx.http('imperial', { precise: true }) })],
  };
}

/**
 * Readers of followed EVM wallets (ADR 0032): Alchemy only, so a whale never spends Zerion's
 * daily budget nor goes through history adapters that would read its whole past.
 */
function followedEvmServices(ctx: BuildContext): FollowedEvmServices | undefined {
  const key = ctx.config.keys.alchemy;
  if (!key) return undefined;
  const url = alchemyRpcUrl(key);
  const history = new AlchemyHistory({
    id: 'alchemy-history',
    http: ctx.http('alchemy', { rpc: true }),
    url,
    clock: ctx.clock,
  });
  const activity = new EvmRpcActivity({
    id: 'alchemy-rpc',
    http: ctx.http('alchemy', { rpc: true }),
    url,
    clock: ctx.clock,
  });
  const balances = new AlchemyPortfolioBalances({ apiKey: key, http: ctx.http('alchemy'), clock: ctx.clock });
  return {
    history,
    chains: EVM_CHAINS.map((c) => c.chainId).filter((c) => history.supportsChain(c)),
    activity: new ActivityRouter(new ProviderRegistry('followed-activity', [activity], { order: [activity.id] })),
    balances: new BalanceRouter(new ProviderRegistry('followed-balances', [balances], { order: [balances.id] })),
  };
}

function tronAdapters(ctx: BuildContext): FamilyAdapters {
  const access = { apiKey: ctx.config.keys.trongrid, http: ctx.http('trongrid', { precise: true }), clock: ctx.clock };
  const options = { ...access, accounts: new TronGridAccounts(access) };
  const { tronscan } = ctx.config.keys;
  const internal = tronscan ? new TronscanInternalCalls({ apiKey: tronscan, http: ctx.http('tronscan') }) : undefined;
  return {
    balances: [new TronGridBalances(options)],
    activity: [new TronGridActivity(options)],
    history: [new TronGridHistory({ ...access, internal })],
    positions: [new TronGridPositions(options)],
    yields: [new TronStakingYields({ ...access, nativePrice: ctx.nativePrice })],
  };
}

function tonAdapters(ctx: BuildContext): FamilyAdapters {
  const options = { apiKey: ctx.config.keys.tonapi, http: ctx.http('tonapi', { precise: true }), clock: ctx.clock };
  return {
    balances: [new TonApiBalances(options)],
    activity: [new TonApiActivity(options)],
    history: [new TonApiHistory(options)],
    positions: [new TonPositions(new TonStaking(options))],
  };
}

/** ENS on Ethereum, SNS on Solana and TON DNS, in the same order as the family's RPC adapters (ADR 0016). */
function nameResolvers(ctx: BuildContext): NameResolver[] {
  const { keys } = ctx.config;
  const ethereum = evmChainByEvmId(1);
  const ens: { id: string; service: string; url: string | undefined }[] = ethereum
    ? [
        {
          id: 'alchemy-rpc',
          service: 'alchemy',
          url: keys.alchemy ? alchemyRpcUrl(keys.alchemy)(ethereum) : undefined,
        },
        { id: 'drpc', service: 'drpc', url: keys.drpc ? drpcUrl(keys.drpc)(ethereum) : undefined },
      ]
    : [];
  const sns = [
    { id: 'helius-rpc', service: 'helius', url: keys.helius ? heliusRpcUrl(keys.helius) : undefined },
    { id: 'solana-rpc', service: 'solana-public', url: SOLANA_PUBLIC_RPC },
  ];
  const resolvers: NameResolver[] = [];
  for (const r of ens) {
    if (r.url) resolvers.push(new EnsResolver({ id: r.id, http: ctx.http(r.service, { rpc: true }), url: r.url }));
  }
  for (const r of sns) {
    if (r.url) {
      resolvers.push(
        new SnsResolver({ id: r.id, http: ctx.http(r.service, { rpc: true, precise: true }), url: r.url }),
      );
    }
  }
  resolvers.push(
    new TonDnsResolver({ apiKey: keys.tonapi, http: ctx.http('tonapi', { precise: true }), clock: ctx.clock }),
  );
  return resolvers;
}

/**
 * EVM chains whose history the free explorer keys read as Alchemy does (tried 2026-12-12): every
 * coin contracts move to the wallet listed by address, and fees with nothing left out. Not the rollups
 * that charge an L1 fee apart (Optimism, Base, Unichain, Scroll): their explorers' lists leave it out.
 * Etherscan serves Base, BNB, Optimism and Avalanche only paid. Blockscout (`packages/evm` keeps its
 * dialect) read Gnosis only, which left the catalog on 2026-12-16.
 */
const ETHERSCAN_CHAINS = [1, 42161, 137, 146] as const;

/** Etherscan for the chains above: before Alchemy, which keeps the others (ADR 0017). */
function explorerHistories(ctx: BuildContext): HistoryProvider[] {
  const { etherscan } = ctx.config.keys;
  const sources = [
    {
      id: 'etherscan-history',
      service: 'etherscan',
      key: etherscan,
      url: etherscanApi,
      chains: ETHERSCAN_CHAINS,
      dialect: 'etherscan',
      settleBlocks: 0,
    },
  ] as const;
  return sources.flatMap(({ id, service, key, url, chains, dialect, settleBlocks }) => {
    if (!key) return [];
    return chains.flatMap((chainId) => {
      const chain = findEvmChain(evmChainId(chainId));
      if (!chain) return [];
      const http = ctx.http(service, { rateLimit: isExplorerRateLimit });
      const options = {
        id,
        http,
        baseUrl: url(chainId),
        apiKey: key,
        chain,
        internalByAddress: true,
        dialect,
        settleBlocks,
        clock: ctx.clock,
      };
      return [new ExplorerHistory(options)];
    });
  });
}

/**
 * Transaction history (ADR 0017): Etherscan and Blockscout for the EVM chains their free keys serve,
 * Alchemy for the others (Transfers API + receipts), Cronos from its explorer (ADR 0030); Solana
 * from its RPC (Helius when configured, else the public one).
 */
function historyAdapters(ctx: BuildContext): HistoryProvider[] {
  const { alchemy, helius, cronosExplorer } = ctx.config.keys;
  const adapters: HistoryProvider[] = [...explorerHistories(ctx)];
  const cronos = findEvmChain(evmChainId(25));
  if (cronosExplorer && cronos) {
    adapters.push(
      new ExplorerHistory({
        id: 'cronos-explorer-history',
        http: ctx.http('cronos-explorer', { rateLimit: isExplorerRateLimit }),
        baseUrl: CRONOS_EXPLORER_API,
        apiKey: cronosExplorer,
        chain: cronos,
        clock: ctx.clock,
      }),
    );
  }
  if (alchemy) {
    adapters.push(
      new AlchemyHistory({
        id: 'alchemy-history',
        http: ctx.http('alchemy', { rpc: true }),
        url: alchemyRpcUrl(alchemy),
        clock: ctx.clock,
      }),
    );
  }
  adapters.push(
    helius
      ? new SolanaHistory({
          id: 'helius-history',
          http: ctx.http('helius', { rpc: true, precise: true }),
          url: heliusRpcUrl(helius),
          clock: ctx.clock,
        })
      : new SolanaHistory({
          id: 'solana-history',
          http: ctx.http('solana-public', { rpc: true, precise: true }),
          url: SOLANA_PUBLIC_RPC,
          clock: ctx.clock,
        }),
  );
  return adapters;
}

/** EVM DeFi positions (block 3c): found by Zerion, Aave v3 health read on chain through Alchemy. */
function evmPositions(ctx: BuildContext): PositionProvider[] {
  const { zerion, alchemy } = ctx.config.keys;
  if (!zerion) return [];
  const inner = new ZerionPositions(zerionOptions(ctx, zerion));
  if (!alchemy) return [inner];
  return [new AaveHealth({ inner, http: ctx.http('alchemy', { rpc: true }), url: alchemyRpcUrl(alchemy) })];
}

/** Archive RPCs for the balance check (block 4d): Alchemy, then dRPC. */
function balanceReaders(ctx: BuildContext): NativeBalanceReader[] {
  const { alchemy, drpc } = ctx.config.keys;
  const readers: NativeBalanceReader[] = [];
  if (alchemy) {
    readers.push(
      new EvmNativeBalanceReader({
        id: 'alchemy-balance-check',
        http: ctx.http('alchemy', { rpc: true }),
        url: alchemyRpcUrl(alchemy),
      }),
    );
  }
  if (drpc) {
    readers.push(
      new EvmNativeBalanceReader({
        id: 'drpc-balance-check',
        http: ctx.http('drpc', { rpc: true }),
        url: drpcUrl(drpc),
      }),
    );
  }
  return readers;
}

function priceAdapters(ctx: BuildContext, families: readonly FamilyAdapters[]): PriceProvider[] {
  const adapters: PriceProvider[] = [
    ...families.flatMap((f) => f.prices ?? []),
    new DefiLlamaPrices({ http: ctx.http('defillama'), clock: ctx.clock }),
    new JupiterPrices({ http: ctx.http('jupiter'), clock: ctx.clock }),
    // Coins held on exchanges, priced by the exchange's own tickers (Fase 8a).
    new HtxPrices({ http: ctx.http('htx'), clock: ctx.clock }),
    new BinancePrices({ http: ctx.http('binance'), clock: ctx.clock }),
    new BybitPrices({ http: ctx.http('bybit'), clock: ctx.clock }),
    new OkxPrices({ http: ctx.http('okx'), clock: ctx.clock }),
  ];
  const key = ctx.config.keys.coingecko;
  if (key) {
    adapters.push(new CoinGeckoPrices({ apiKey: key, http: ctx.http('coingecko'), clock: ctx.clock }));
  }
  return adapters;
}

function only(order: readonly string[], adapters: readonly { id: string }[]): string[] {
  const available = new Set(adapters.map((a) => a.id));
  return order.filter((id) => available.has(id));
}

function priceRouter(adapters: readonly PriceProvider[], clock: Clock, ttlMs = PRICE_TTL_MS): PriceRouter {
  return new PriceRouter(new ProviderRegistry('prices', adapters, priceRegistryConfig(adapters)), {
    ttlMs,
    missTtlMs: PRICE_MISS_TTL_MS,
    clock,
  });
}

/** Price order, with per-chain overrides limited to the adapters actually configured. */
function priceRegistryConfig(adapters: readonly PriceProvider[]): RegistryConfig {
  const byChain = Object.fromEntries(
    Object.entries(PRICE_ORDER_BY_CHAIN).map(([chain, order]) => [chain, only(order, adapters)]),
  );
  return { order: only(PRICE_ORDER, adapters), byChain };
}

const FAMILY_CHAINS: Readonly<Record<string, readonly ChainId[]>> = {
  eip155: EVM_CHAINS.map((c) => c.chainId),
  solana: [SOLANA_MAINNET],
  steem: [STEEM.chainId],
  hive: [HIVE.chainId],
  bip122: [BITCOIN_MAINNET, DOGECOIN_MAINNET, LITECOIN_MAINNET],
  tron: [TRON_MAINNET],
  ton: [TON_MAINNET],
  cosmos: [COSMOS_HUB.chainId, THORCHAIN.chainId, CRONOS_POS.chainId],
  kaspa: [KASPA_MAINNET],
};

/**
 * The chains a wallet may be on. Families whose chains have their own address formats (Bitcoin,
 * Litecoin and Dogecoin, ADR 0023 and 0029; Cosmos chains by prefix, ADR 0024) give the address's
 * chain only (both Bitcoin and Litecoin for a key with a Bitcoin prefix).
 */
function familyChains(wallet: WalletAddress): readonly ChainId[] {
  if (wallet.namespace === 'bip122') return bip122ChainsOf(wallet.address);
  if (wallet.namespace === CEX_NAMESPACE) {
    const exchange = exchangeOfAddress(wallet.address);
    return exchange ? [cexChainId(exchange)] : [];
  }
  if (wallet.namespace === 'cosmos') {
    const chain = cosmosChainOf(wallet.address);
    return chain ? [chain.chainId] : [];
  }
  return FAMILY_CHAINS[wallet.namespace] ?? [];
}

/**
 * The platform's bot (ADR 0043). Its polls wait up to 25 s for a message, so the client waits longer;
 * one gate for polls and messages, a few messages a second at most (Telegram allows 30).
 */
function telegramBot(ctx: BuildContext): ChatChannel | undefined {
  const token = ctx.config.telegramBotToken;
  if (token === undefined) return undefined;
  return new TelegramBot({
    http: ctx.http('telegram', { timeoutMs: 40_000, answered: TELEGRAM_ANSWERED_STATUSES }),
    token,
  });
}

/** Every chain the worker can read, all families together (they must exist in the `chains` table). */
export const ALL_CHAINS: readonly ChainId[] = Object.values(FAMILY_CHAINS).flat();

/** Composition root of the capability routers: the only place that knows concrete adapters. */
export function buildServices(config: WorkerConfig, deps: ServiceDependencies): WorkerServices {
  const clock = deps.clock ?? systemClock;
  const gates = new GateRegistry(gatePolicies(config), { clock, quotaStore: deps.quotaStore });
  // The price router is built after the adapters that ask it for the price of a native coin.
  const router: { prices?: PriceRouter } = {};
  const nativePrice = async (asset: AssetId): Promise<DecimalString | undefined> =>
    (await router.prices?.getPrices([asset]))?.prices.find((p) => p.assetId === asset)?.usd;
  const ctx: BuildContext = {
    config,
    clock,
    readings: deps.readings,
    nativePrice,
    http: (service, options = {}) =>
      new HttpClient(gates.gate(service), {
        fetch: deps.fetch,
        detectRateLimit: options.rateLimit ?? (options.rpc === true ? isJsonRpcRateLimit : undefined),
        preciseIntegers: options.precise === true,
        timeoutMs: options.timeoutMs,
        answeredStatuses: options.answered,
      }),
    tokenHints: (_wallet, chain) => deps.knownTokens(chain),
    get llamaHistory() {
      return llamaHistory;
    },
  };
  const llamaHistory = new DefiLlamaPriceHistory({ http: ctx.http('defillama') });
  const binance = new BinanceCandles({ http: ctx.http('binance'), clock });
  const families = [
    evmAdapters(ctx),
    solanaAdapters(ctx),
    grapheneAdapters(ctx),
    bitcoinAdapters(ctx),
    tronAdapters(ctx),
    tonAdapters(ctx),
    cosmosAdapters(ctx),
    kaspaAdapters(ctx),
  ];
  const balances = families.flatMap((f) => f.balances);
  const activity = families.flatMap((f) => f.activity);
  const prices = priceAdapters(ctx, families);
  router.prices = priceRouter(prices, clock);
  const freePrices = prices.filter((p) => p.id !== 'coingecko');
  const trackedPrices = priceRouter(freePrices, clock);
  const livePrices = priceRouter(freePrices, clock, LIVE_PRICE_TTL_MS);
  const swapCoins = new SwapCoinBook();
  const pagePrices = swapPrices(krakenPrices(ctx), livePrices);
  const {
    market: hyperliquidMarket,
    history: hyperliquidHistory,
    perps: hyperliquidPerps,
    basket: hyperliquidBasket,
    ...hyperliquid
  } = hyperliquidAdapters(ctx);
  const pacifica = pacificaAdapters(ctx);
  const imperial = imperialAdapters(ctx, hyperliquid.venueCandles);
  const arch = archAdapters(ctx);
  const perps = perpVenues(ctx);
  const binanceFunding = new BinanceFundingHistory({ http: ctx.http('binance-futures') });
  const transfers = transferProviders(ctx);
  const llamaYields = new DefiLlamaYields({
    http: ctx.http('defillama-yields', { timeoutMs: 60_000 }),
    coinsHttp: ctx.http('defillama'),
  });
  return {
    providerStatus: () => gates.statuses(),
    ...hyperliquid,
    venueAccounts: [
      ...hyperliquid.venueAccounts,
      ...pacifica.venueAccounts,
      ...imperial.venueAccounts,
      ...arch.venueAccounts,
    ],
    arch: arch.arch,
    venues: [...hyperliquid.venues, ...pacifica.venues, ...imperial.venues, ...arch.venues],
    venueCandles: [
      ...hyperliquid.venueCandles,
      ...pacifica.venueCandles,
      ...imperial.venueCandles,
      ...arch.venueCandles,
    ],
    venueCalls: [new PacificaDeposits(), ...imperial.venueCalls],
    market: {
      fast: [hyperliquidMarket],
      hourly: marketSources(ctx, perps, hyperliquidPerps),
      candles: binance,
      liquidations: liquidationStreams(ctx),
    },
    // The venue's own history first; Binance's perps for the years before it (ADR 0044).
    marketHistory: {
      candles: [...hyperliquidHistory.candles, new BinancePerpCandles({ http: ctx.http('binance-futures') })],
      funding: [...hyperliquidHistory.funding, binanceFunding],
    },
    perpQuotes: [
      hyperliquidPerps,
      perps.pacifica,
      perps.extended,
      perps.lighter,
      perps.aster,
      perps.arch,
      perps.imperial,
    ],
    coinBaskets: { ...hyperliquidBasket, signal: binanceFunding },
    smartTraderLists: smartTraderLists(ctx),
    airdrops: airdropServices(ctx),
    news: newsServices(ctx),
    followedEvm: followedEvmServices(ctx),
    chat: telegramBot(ctx),
    familyChains,
    balances: new BalanceRouter(new ProviderRegistry('balances', balances, { order: only(BALANCE_ORDER, balances) })),
    activity: new ActivityRouter(new ProviderRegistry('activity', activity, { order: only(ACTIVITY_ORDER, activity) })),
    prices: router.prices,
    trackedPrices,
    liveHoldings: liveHoldingsReaders(ctx),
    livePrices,
    lookups: {
      names: nameResolvers(ctx),
      directories: families.flatMap((f) => f.directories ?? []),
      perpAccounts: hyperliquid.perpAccounts,
      channels: new TelegramChannelPreviews({ http: ctx.http('telegram', { timeoutMs: 10_000 }) }),
      depositSwaps: {
        quoters: [
          ...depositSwapQuoters(ctx, swapCoins),
          ...signedRouteQuoters(ctx, ownSwapCosts(ctx, swapCoins, pagePrices)),
        ],
        openers: depositSwapOpeners(ctx, swapCoins),
        prices: pagePrices,
        addressFor: quoteAddress,
        coin: (asset) => swapCoins.coin(asset),
        clock,
        outages: new SwapOutages(() => clock.now()),
      },
      swapFeeHolders: swapFeeHolders(ctx),
    },
    transfers,
    calls: transfers,
    transactionCosts: transfers,
    swapRoutes: swapRoutes(ctx),
    ownSwaps: ownSwapReads(ctx, swapCoins, pagePrices),
    swapComparison: swapComparison(ctx),
    depositSwapFollowers: depositSwapFollowers(ctx, swapCoins),
    swapCoins: { book: swapCoins, ...swapCoinSources(ctx) },
    swapPrices: pagePrices,
    history: [...historyAdapters(ctx), ...families.flatMap((f) => f.history ?? [])],
    // Chains that derive some prices come first: they pass the others through to DefiLlama.
    priceHistory: [...families.flatMap((f) => f.priceHistory ?? []), llamaHistory],
    balanceReaders: balanceReaders(ctx),
    yields: [llamaYields, ...families.flatMap((f) => f.yields ?? [])],
    poolLinks: {
      provider: new DefiLlamaPoolLinks({ http: ctx.http('defillama-pool-links', { timeoutMs: 30_000 }) }),
      poolSource: llamaYields.id,
    },
    protocols: [new DefiLlamaProtocols({ http: ctx.http('defillama-protocols', { timeoutMs: 60_000 }) })],
    // Real candles from the exchange first; coins held on an exchange from that exchange's own
    // markets; DefiLlama's prices for every other token (ADR 0021).
    candles: [
      binance,
      new HtxExchangeCandles({ http: ctx.http('htx') }),
      new BinanceExchangeCandles({ http: ctx.http('binance') }),
      new BybitExchangeCandles({ http: ctx.http('bybit') }),
      new OkxExchangeCandles({ http: ctx.http('okx') }),
      new DefiLlamaCandles({ http: ctx.http('defillama', { timeoutMs: 30_000 }) }),
    ],
    liveCandles: [binance],
    // Names and logos of the coins held on exchanges: CoinGecko only (it needs the key).
    ...(ctx.config.keys.coingecko
      ? { coins: new CoinGeckoTickers({ apiKey: ctx.config.keys.coingecko, http: ctx.http('coingecko') }) }
      : {}),
    exchangeReaders: new Map<ExchangeId, ExchangeReader>([
      ['htx', new HtxReader({ http: ctx.http('htx'), clock })],
      ['binance', new BinanceReader({ http: ctx.http('binance'), clock })],
      ['bybit', new BybitReader({ http: ctx.http('bybit'), clock })],
      ['okx', new OkxReader({ http: ctx.http('okx'), clock })],
    ]),
    campaigns: [new MerklCampaigns({ http: ctx.http('merkl', { timeoutMs: 30_000 }), clock })],
    positions: positionRouter([...families.flatMap((f) => f.positions ?? []), ...evmPositions(ctx)]),
  };
}
