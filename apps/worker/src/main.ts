import { randomUUID } from 'node:crypto';
import {
  HYPERLIQUID,
  ownSwapCoin,
  type AssetId,
  type ChainId,
  type Price,
  type SwapRequestKind,
  type VenueAccounts,
  type VenueNetwork,
} from '@defigents/core';
import {
  alertDelivered,
  createDatabase,
  dueAlerts,
  marketCandleBounds,
  oldestMarketMetric,
  recordMarketCandles,
  recordMarketMetrics,
  poolsDueForLinks,
  raiseOperatorAlert,
  recordSwapQuotes,
  savedSwapCoins,
  saveSwapCoins,
  replaceIncentiveCampaigns,
  replaceProtocols,
  replaceYieldPools,
  savePoolLinks,
  swapQuoteRounds,
} from '@defigents/db';
import { systemClock } from '@defigents/providers';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadConfig } from './config.ts';
import { errorText, log } from './log.ts';
import { PostgresPortfolioStore } from './postgres-store.ts';
import { PostgresExchangeStore } from './exchange-store.ts';
import { checkExchangeAccount, readExchangeWallet } from './jobs/exchange-jobs.ts';
import type { PortfolioServices } from './jobs/portfolio-jobs.ts';
import type { WalletRef } from './store.ts';
import {
  AGENTS_JOB,
  AGENTS_QUEUE,
  arrivalJobId,
  backtestRequestSchema,
  HISTORY_JOB,
  HISTORY_QUEUE,
  JOB,
  LOOKUP_QUEUE,
  refreshJobId,
  TRACK_TRANSFER_OPTIONS,
  trackTransferJobId,
} from '@defigents/jobs';
import { PostgresHistoryStore } from './history-store.ts';
import { createHistoryProcessor, planHistoryFor, readHistoryNow } from './jobs/history-jobs.ts';
import { oneAtATime } from './jobs/one-at-a-time.ts';
import { backfillPrices } from './jobs/price-backfill.ts';
import { refreshCandles } from './jobs/candles.ts';
import { refreshPoolLinks } from './jobs/pool-links.ts';
import {
  refreshFundingHistory,
  refreshMarketCandles,
  STRATEGY_MARKETS,
  type MarketHistoryStore,
} from './jobs/market-history.ts';
import { refreshCampaigns, refreshProtocols, refreshYields } from './jobs/yields.ts';
import { recordSwapQuoteRound, type SwapQuoteStore } from './jobs/swap-quotes.ts';
import { refreshSwapCoins, type SwapCoinShelf } from './jobs/swap-coins.ts';
import { PostgresCandleStore } from './candle-store.ts';
import { PostgresDepositSwapStore } from './deposit-swap-store.ts';
import { PostgresReferralStore } from './swap-referral-store.ts';
import { PostgresOwnSwapCostStore } from './own-swap-cost-store.ts';
import { startDepositSwaps } from './deposit-swaps.ts';
import { PostgresBacktestStore } from './backtest-store.ts';
import { runStrategyBacktest } from './jobs/backtest.ts';
import { CoinBasketRunner } from './jobs/coin-baskets.ts';
import { IchimokuRunner } from './jobs/ichimoku.ts';
import { TradeIdeaFinder } from './jobs/trade-ideas.ts';
import { FundingTrialRunner } from './jobs/funding-trials.ts';
import { LimitProbeRunner } from './jobs/limit-probes.ts';
import {
  PostgresCoinBasketStore,
  PostgresFundingTrialStore,
  PostgresIchimokuStore,
  PostgresLimitProbeStore,
} from './funding-trial-store.ts';
import { PostgresPriceHistoryStore } from './price-history-store.ts';
import { btcSwingsOf, PostgresTradeIdeaStore } from './trade-idea-store.ts';
import { LiveWallets } from './jobs/live-wallets.ts';
import { createLookupProcessor } from './jobs/lookup-jobs.ts';
import { createAgentsProcessor } from './jobs/transfer-jobs.ts';
import { PostgresOperationStore } from './operation-store.ts';
import { tellOperator, watchJobRuns } from './job-status.ts';
import { publishWorkerStatus } from './worker-status.ts';
import { createProcessor, QUEUE_NAME, scheduleRecurringJobs, snapshotNow } from './queue.ts';
import { startSmartMoney } from './smart-money.ts';
import { postgresAirdropStore, postgresFactsStore, startAirdrops } from './airdrops.ts';
import { postgresNewsStore, startNews } from './news.ts';
import { PostgresRewardStore } from './reward-store.ts';
import { PostgresPointsStore } from './points-store.ts';
import { PostgresVenueMoveStore } from './venue-move-store.ts';
import { PostgresVenueStore } from './venue-store.ts';
import { PostgresVenueValueStore } from './venue-value-store.ts';
import { recordVenueValues } from './jobs/venue-values.ts';
import { buildServices, KNOWN_TOKENS_PER_CHAIN } from './services.ts';
import { ValkeyQuotaStore } from './valkey-quota-store.ts';
import { ValkeyReadingStore } from './valkey-reading-store.ts';
import { quotaAlerts, swapGasAlert, swapPausedAlert } from './alerts/operator-watch.ts';
import { PostgresChatAccounts } from './alerts/telegram-store.ts';
import { startTelegramLoops } from './alerts/telegram-loop.ts';

/**
 * Worker process (ADR 0008): one process, concurrency 1. Providers are rate-limited anyway, and a
 * single process keeps the in-memory rate limiters exact; budgets live in Valkey.
 */
/** How often every wallet and chain gets a history step (catching up with new transactions). */
const HISTORY_PLAN_INTERVAL_MS = 15 * 60_000;
/** History steps running together. */
const HISTORY_CONCURRENCY = 3;
/** How often past prices are filled for the assets moved (block 4d). */
const PRICE_BACKFILL_INTERVAL_MS = 6 * 3_600_000;
/** How often the yields of DeFi pools are read again (block 3e-3: DefiLlama updates them every hour). */
const YIELDS_INTERVAL_MS = 3_600_000;
/** How often the candles of the coin charts are read again (ADR 0021): the hourly ones move. */
const CANDLES_INTERVAL_MS = 15 * 60_000;
/** How often the exchange's open candles are read (ADR 0021): the coin pages show the price live. */
const LIVE_CANDLES_INTERVAL_MS = 60_000;
/** Where the reading of the Telegram bot's queue stopped (ADR 0043). */
const TELEGRAM_POSITION_KEY = 'telegram:position';
/** How often the strategies' market candles are read (Agents 4-4): the shortest interval is 15 minutes. */
const MARKET_CANDLES_INTERVAL_MS = 15 * 60_000;
/** How often their past funding is read (Agents 4-4): paid every hour. */
const FUNDING_HISTORY_INTERVAL_MS = 3_600_000;
/** How often the simulated funding bots take a step (Agents 5-1): the venues pay every hour. */
const FUNDING_TRIALS_INTERVAL_MS = 3_600_000;
/** How often limit orders are simulated on their pairs (Agents 5-2): a little more than the orders wait. */
const LIMIT_PROBES_INTERVAL_MS = 30 * 60_000;
/**
 * When the simulated baskets of coins take a step (Agents 7): a few minutes past every hour, once the
 * exchanges have published what they paid at the end of the last one.
 */
const COIN_BASKETS_SCHEDULE = '4 * * * *';
/**
 * When the simulated Ichimoku takes a step (Agents 10): after the baskets, whose Mondays read the same
 * candles from the same exchange.
 */
const ICHIMOKU_SCHEDULE = '8 * * * *';
/** When it looks for trade ideas (Agents 14): a minute after the candles close, then again for what was missing. */
const TRADE_IDEAS_SCHEDULE = '1-56/5 * * * *';
/** When the swap services are asked for their quotes (ADR 0056): away from the jobs at the hour. */
const SWAP_QUOTES_SCHEDULE = '20 * * * *';
/** How often the facts about DeFi protocols are read again (block 3e-2): they change slowly. */
const PROTOCOLS_INTERVAL_MS = 24 * 3_600_000;
/** The lists change a few times a month, but which of their coins are really swapped may change in a day. */
const SWAP_COINS_INTERVAL_MS = 4 * 3_600_000;

/** The managed wallets' venue accounts on the network in use (Agents 3-10f, 8-3), valued at each snapshot. */
function venueValuesOf(
  accounts: readonly VenueAccounts[],
  network: VenueNetwork,
  store: PostgresVenueValueStore,
): NonNullable<PortfolioServices['venueValues']> {
  const served = accounts.filter((a) => a.network === network);
  if (served.length === 0) throw new Error(`no venue account adapter on ${network}`);
  const deps = { store, clock: systemClock };
  return {
    record: async (wallet) => {
      await recordVenueValues(wallet, served, deps);
      // Its key on Arch is not an address of a chain we read: its account follows the EVM one (ADR 0060).
      if (wallet.namespace !== 'eip155') return;
      const address = await store.archAddress(wallet);
      if (address !== undefined) await recordVenueValues({ ...wallet, namespace: 'arch', address }, served, deps);
    },
  };
}

/** The strategies' market history in the database (Agents 4-4): candles and the `funding` series. */
function marketHistoryStore(db: Parameters<typeof recordMarketCandles>[0]): MarketHistoryStore {
  return {
    candleBounds: (series) => marketCandleBounds(db, series),
    saveCandles: (series, candles) => recordMarketCandles(db, series, candles),
    oldestFunding: (venue, coin) => oldestMarketMetric(db, { venue, metric: 'funding', subject: coin }),
    saveFunding: (venue, coin, rates) =>
      recordMarketMetrics(
        db,
        rates.map((r) => ({ venue, metric: 'funding', subject: coin, value: r.rate, at: r.at })),
      ),
  };
}

/** The hourly quotes of the swap services, or no schedule at all: BullMQ keeps the one of an earlier start. */
async function scheduleSwapQuotes(queue: Queue, on: boolean): Promise<void> {
  if (!on) {
    await queue.removeJobScheduler(HISTORY_JOB.recordSwapQuotes);
    return;
  }
  await queue.upsertJobScheduler(
    HISTORY_JOB.recordSwapQuotes,
    { pattern: SWAP_QUOTES_SCHEDULE },
    { name: HISTORY_JOB.recordSwapQuotes, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const database = createDatabase({
    connectionString: config.databaseUrl,
    maxConnections: 3,
    applicationName: 'defigents-worker',
  });
  // BullMQ requires maxRetriesPerRequest: null on the connections it blocks on.
  const redis = new Redis(config.valkeyUrl, { maxRetriesPerRequest: null });
  const store = new PostgresPortfolioStore(database.db);
  const services = buildServices(config, {
    quotaStore: new ValkeyQuotaStore(redis),
    readings: new ValkeyReadingStore(redis),
    knownTokens: (chain) => store.knownTokens(chain, KNOWN_TOKENS_PER_CHAIN),
  });
  // Exchange accounts (Fase 8a, ADR 0027): read with their own keys, which only this worker opens.
  const exchangeDeps = {
    store: new PostgresExchangeStore(database.db),
    readers: services.exchangeReaders,
    privateKey: config.exchangeSealPrivateKey,
    clock: systemClock,
  };
  const portfolioServices = {
    ...services,
    exchanges: { read: (ref: WalletRef) => readExchangeWallet(ref, exchangeDeps) },
    venueValues: venueValuesOf(services.venueAccounts, config.venueNetwork, new PostgresVenueValueStore(database.db)),
  };
  const deps = {
    store,
    services: portfolioServices,
    clock: systemClock,
    discoveryIntervalMs: config.discoveryIntervalMs,
  };
  const settings = { snapshotIntervalMs: config.snapshotIntervalMs, pricesIntervalMs: config.pricesIntervalMs };

  // Transaction history (ADR 0017): one step at a time, its own queue; read when balances change.
  const historyQueue = new Queue(HISTORY_QUEUE, { connection: redis });
  const historyDeps = {
    store,
    history: new PostgresHistoryStore(database.db),
    providers: services.history,
    balanceReaders: services.balanceReaders,
  };
  // A snapshot that sees the balances of a chain change asks for a history step there.
  const hooks = {
    catchUpHistory: (ref: WalletRef, chains: readonly ChainId[]) =>
      planHistoryFor(historyQueue, historyDeps, ref, chains),
    // Only the gaps are read: cheap when there is nothing new.
    checkExchange: (ref: { tenantId: string; accountId: string }) => checkExchangeAccount(ref, exchangeDeps),
    fillPastPrices: async () => {
      await historyQueue.add(
        HISTORY_JOB.backfillPrices,
        {},
        { jobId: 'backfill-prices-on-request', removeOnComplete: true, removeOnFail: true },
      );
    },
  };

  const queue = new Queue(QUEUE_NAME, { connection: redis });
  // Failed snapshots kept by earlier versions hold their wallets' job ids.
  await queue.clean(0, 10_000, 'failed');
  await scheduleRecurringJobs(queue, settings);
  const worker = new Worker(QUEUE_NAME, createProcessor(queue, deps, settings, hooks), {
    connection: redis,
    concurrency: 1,
  });
  worker.on('failed', (job, error) => {
    log.warn('job fallito', { job: job?.name, attempts: job?.attemptsMade, error: errorText(error) });
  });
  worker.on('error', (error) => {
    log.error('errore del worker', { error: errorText(error) });
  });
  const { book: swapCoinBook, finder: swapTokenFinder } = services.swapCoins;
  swapCoinBook.replace(await savedSwapCoins(database.db));
  const swapCoinShelf: SwapCoinShelf = {
    saved: () => savedSwapCoins(database.db),
    save: (coins) => saveSwapCoins(database.db, coins),
    onSaved: (coins) => {
      swapCoinBook.replace(coins);
    },
  };
  const swapTokens = swapTokenFinder && { ...swapCoinShelf, finder: swapTokenFinder };
  // Lookups answer a user who is waiting: their own queue, never behind snapshots (ADR 0016).
  const depositSwaps = services.lookups.depositSwaps && {
    ...services.lookups.depositSwaps,
    onPaused: (provider: string, kind: SwapRequestKind): void => {
      tellOperator(database.db, swapPausedAlert(provider, kind));
    },
    keepPrices: async (prices: readonly Price[]): Promise<void> => {
      await store.saveAssets(
        prices.flatMap(({ assetId, provenance }) => {
          const coin = swapCoinBook.coin(assetId);
          return coin === undefined ? [] : [{ assetId, symbol: coin.symbol, decimals: coin.decimals, provenance }];
        }),
      );
      await store.savePrices(prices);
    },
  };
  const lookups = new Worker(LOOKUP_QUEUE, createLookupProcessor({ ...services.lookups, depositSwaps, swapTokens }), {
    connection: redis,
    concurrency: 4,
  });
  lookups.on('error', (error) => {
    log.error('lookup worker error', { error: errorText(error) });
  });
  const liveWallets = new LiveWallets({
    readers: services.liveHoldings,
    portfolio: deps,
    prices: services.livePrices,
    knownTokens: (chain) => store.knownTokens(chain, KNOWN_TOKENS_PER_CHAIN),
    snapshotNow: (ref) => snapshotNow(queue, ref),
    catchUpHistory: hooks.catchUpHistory,
  });
  // Transfers of managed wallets (Agents 2): built and broadcast while the user waits, then followed;
  // accounts on venues (Agents 3-5): read and sent to while the user waits.
  const agentsQueue = new Queue(AGENTS_QUEUE, { connection: redis });
  const agents = new Worker(
    AGENTS_QUEUE,
    createAgentsProcessor({
      providers: services.transfers,
      venueAccounts: services.venueAccounts,
      venues: services.venues,
      venueCandles: services.venueCandles,
      venueCalls: services.venueCalls,
      arch: services.arch,
      swaps: { routes: services.swapRoutes, calls: services.calls, now: () => new Date() },
      ownSwaps: services.ownSwaps && {
        ...services.ownSwaps,
        onLowGas: (chain, empty) => {
          const coin = ownSwapCoin(chain);
          const network = coin && swapCoinBook.coin(coin)?.network;
          tellOperator(database.db, swapGasAlert(network ?? chain, empty));
        },
      },
      liveWallets,
      store: new PostgresOperationStore(database.db),
      schedule: async (data, delay) => {
        await agentsQueue.add(AGENTS_JOB.trackTransfer, data, {
          ...TRACK_TRANSFER_OPTIONS,
          jobId: trackTransferJobId(data.operationId, data.round),
          delay,
        });
      },
      moves: new PostgresVenueMoveStore(database.db),
      readHistoryNow: (ref, chain) => readHistoryNow(historyQueue, ref, chain),
      scheduleArrival: async (data, delay) => {
        await agentsQueue.add(AGENTS_JOB.trackArrival, data, {
          ...TRACK_TRANSFER_OPTIONS,
          jobId: arrivalJobId(data.operationId, data.round),
          delay,
        });
      },
      refresh: async (tenantId) => {
        await queue.add(
          JOB.refreshWorkspace,
          { tenantId },
          { jobId: refreshJobId(tenantId), removeOnComplete: true, removeOnFail: true },
        );
      },
    }),
    // The live looks take a few seconds each: room is left for what the user is sending meanwhile.
    { connection: redis, concurrency: 6 },
  );
  agents.on('failed', (job, error) => {
    log.warn('agents job failed', { job: job?.name, attempts: job?.attemptsMade, error: errorText(error) });
  });
  agents.on('error', (error) => {
    log.error('agents worker error', { error: errorText(error) });
  });
  // Failed steps kept by earlier versions hold their job ids and would block those histories.
  await historyQueue.clean(0, 10_000, 'failed');
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.plan,
    { every: HISTORY_PLAN_INTERVAL_MS },
    { name: HISTORY_JOB.plan, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.backfillPrices,
    { every: PRICE_BACKFILL_INTERVAL_MS },
    { name: HISTORY_JOB.backfillPrices, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshYields,
    { every: YIELDS_INTERVAL_MS },
    { name: HISTORY_JOB.refreshYields, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshProtocols,
    { every: PROTOCOLS_INTERVAL_MS },
    { name: HISTORY_JOB.refreshProtocols, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshCandles,
    { every: CANDLES_INTERVAL_MS },
    { name: HISTORY_JOB.refreshCandles, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshLiveCandles,
    { every: LIVE_CANDLES_INTERVAL_MS },
    { name: HISTORY_JOB.refreshLiveCandles, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshMarketCandles,
    { every: MARKET_CANDLES_INTERVAL_MS },
    { name: HISTORY_JOB.refreshMarketCandles, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshFundingHistory,
    { every: FUNDING_HISTORY_INTERVAL_MS },
    { name: HISTORY_JOB.refreshFundingHistory, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.stepFundingTrials,
    { every: FUNDING_TRIALS_INTERVAL_MS },
    { name: HISTORY_JOB.stepFundingTrials, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.probeLimitOrders,
    { every: LIMIT_PROBES_INTERVAL_MS },
    { name: HISTORY_JOB.probeLimitOrders, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.stepCoinBaskets,
    { pattern: COIN_BASKETS_SCHEDULE },
    { name: HISTORY_JOB.stepCoinBaskets, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.stepIchimoku,
    { pattern: ICHIMOKU_SCHEDULE },
    { name: HISTORY_JOB.stepIchimoku, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.findTradeIdeas,
    { pattern: TRADE_IDEAS_SCHEDULE },
    { name: HISTORY_JOB.findTradeIdeas, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshCampaigns,
    { every: YIELDS_INTERVAL_MS },
    { name: HISTORY_JOB.refreshCampaigns, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshPoolLinks,
    { every: YIELDS_INTERVAL_MS },
    { name: HISTORY_JOB.refreshPoolLinks, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  const { swapComparison } = services;
  await scheduleSwapQuotes(historyQueue, swapComparison !== undefined);
  await historyQueue.upsertJobScheduler(
    HISTORY_JOB.refreshSwapCoins,
    { every: SWAP_COINS_INTERVAL_MS },
    { name: HISTORY_JOB.refreshSwapCoins, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  // The schedule goes on from the last run: a release that knows a new network would show it only hours later.
  await historyQueue.add(
    HISTORY_JOB.refreshSwapCoins,
    {},
    { jobId: 'refresh-swap-coins-at-start', removeOnComplete: true, removeOnFail: true },
  );
  const swapQuoteStore: SwapQuoteStore = {
    rounds: () => swapQuoteRounds(database.db),
    save: (round, samples) => recordSwapQuotes(database.db, round, samples),
  };
  const candleStore = new PostgresCandleStore(database.db);
  // Older daily candles too (every coin's full history); the every-minute refresh only the newest.
  const candles = { store: candleStore, providers: services.candles, older: new Set<AssetId>() };
  const liveCandles = { store: candleStore, providers: services.liveCandles, live: true };
  // The strategies' markets (Agents 4-4): what is already read back to the start stays known until a restart.
  const marketHistory = {
    markets: STRATEGY_MARKETS,
    ...services.marketHistory,
    store: marketHistoryStore(database.db),
    clock: systemClock,
    exhausted: new Set<string>(),
  };
  // Backtests asked from the operator page (Agents 4-5): the market's rules from the venue's mainnet.
  const hyperliquidMainnet = services.venues.find((v) => v.venue === HYPERLIQUID && v.network === 'mainnet');
  const backtests = {
    store: new PostgresBacktestStore(database.db),
    instruments: () => hyperliquidMainnet?.instruments() ?? Promise.resolve([]),
  };
  const fundingTrialStore = new PostgresFundingTrialStore(database.db);
  const fundingTrials = new FundingTrialRunner({
    venues: services.perpQuotes,
    store: fundingTrialStore,
    clock: systemClock,
  });
  const limitProbes = new LimitProbeRunner({
    venues: services.perpQuotes,
    trials: fundingTrialStore,
    store: new PostgresLimitProbeStore(database.db),
    clock: systemClock,
    newId: randomUUID,
  });
  const coinBaskets = new CoinBasketRunner({
    sources: services.coinBaskets,
    store: new PostgresCoinBasketStore(database.db),
    clock: systemClock,
  });
  const ichimoku = new IchimokuRunner({
    sources: services.coinBaskets,
    store: new PostgresIchimokuStore(database.db),
    clock: systemClock,
  });
  const tradeIdeas = new TradeIdeaFinder({
    providers: services.marketHistory.candles,
    swings: (now) => btcSwingsOf(database.db, now),
    store: new PostgresTradeIdeaStore(database.db),
    clock: systemClock,
  });
  const backfill = {
    store: new PostgresPriceHistoryStore(database.db),
    providers: services.priceHistory,
    asked: new Set<string>(),
  };
  // Several histories at once (different chains mostly use different providers); the gates are
  // shared in this process, so the rate limits stay exact.
  const history = new Worker(
    HISTORY_QUEUE,
    createHistoryProcessor(historyQueue, historyDeps, {
      [HISTORY_JOB.backfillPrices]: () => backfillPrices(backfill),
      [HISTORY_JOB.refreshYields]: () =>
        refreshYields({
          providers: services.yields,
          save: (source, pools) => replaceYieldPools(database.db, source, pools),
        }),
      [HISTORY_JOB.refreshCandles]: () => refreshCandles(candles),
      [HISTORY_JOB.refreshLiveCandles]: oneAtATime(HISTORY_JOB.refreshLiveCandles, () => refreshCandles(liveCandles)),
      [HISTORY_JOB.refreshMarketCandles]: () => refreshMarketCandles(marketHistory),
      [HISTORY_JOB.refreshFundingHistory]: () => refreshFundingHistory(marketHistory),
      [HISTORY_JOB.runBacktest]: async (job) => {
        const outcome = await runStrategyBacktest(backtestRequestSchema.parse(job.data), 'operator', backtests);
        return outcome.status === 'done' ? 1 : 0;
      },
      [HISTORY_JOB.stepFundingTrials]: () => fundingTrials.step(),
      [HISTORY_JOB.probeLimitOrders]: () => limitProbes.step(),
      [HISTORY_JOB.stepCoinBaskets]: () => coinBaskets.step(),
      [HISTORY_JOB.stepIchimoku]: () => ichimoku.step(),
      [HISTORY_JOB.findTradeIdeas]: oneAtATime(HISTORY_JOB.findTradeIdeas, () => tradeIdeas.run()),
      [HISTORY_JOB.recordSwapQuotes]: async () =>
        swapComparison === undefined
          ? 0
          : recordSwapQuoteRound({ ...swapComparison, store: swapQuoteStore, clock: systemClock }),
      [HISTORY_JOB.refreshSwapCoins]: () => refreshSwapCoins({ ...services.swapCoins, ...swapCoinShelf }),
      [HISTORY_JOB.refreshCampaigns]: () =>
        refreshCampaigns({
          providers: services.campaigns,
          save: (source, campaigns) => replaceIncentiveCampaigns(database.db, source, campaigns),
        }),
      [HISTORY_JOB.refreshPoolLinks]: () =>
        refreshPoolLinks({
          provider: services.poolLinks.provider,
          due: (staleBefore, limit) => poolsDueForLinks(database.db, services.poolLinks.poolSource, staleBefore, limit),
          save: (source, links) => savePoolLinks(database.db, source, links),
          now: () => Date.now(),
        }),
      [HISTORY_JOB.refreshProtocols]: () =>
        refreshProtocols({
          providers: services.protocols,
          save: (source, protocols) => replaceProtocols(database.db, source, protocols),
        }),
    }),
    {
      connection: redis,
      concurrency: HISTORY_CONCURRENCY,
    },
  );
  // Smart money (ADR 0032): followed traders and the discovery, on their own queues.
  const stopSmartMoney = await startSmartMoney({
    redis,
    db: database.db,
    reader: services.perpAccounts,
    leaderboard: services.traderLeaderboard,
    vaults: services.vaults,
    smartTraderLists: services.smartTraderLists,
    followedEvm: services.followedEvm,
    prices: services.trackedPrices,
    market: services.market,
    clock: systemClock,
  });
  // Airdrops (Fase 2, ADR 0037): the curated channel, its posts read by the model, the projects' facts,
  // the wallets' trading on the cards' venues, the rewards waiting for the EVM wallets.
  const stopAirdrops = await startAirdrops(redis, database.db, {
    ...services.airdrops,
    store: postgresAirdropStore(database.db),
    factsStore: postgresFactsStore(database.db),
    venueStore: new PostgresVenueStore(database.db),
    rewardStore: new PostgresRewardStore(database.db),
    pointsStore: new PostgresPointsStore(database.db),
    clock: systemClock,
  });
  // The news of the public Telegram channels (ADR 0066), sorted by the same language model.
  const stopNews = await startNews(redis, database.db, {
    ...services.news,
    store: postgresNewsStore(database.db),
    clock: systemClock,
  });
  // The admin page (ADR 0031): how the external services are doing, and every finished job. A
  // provider whose budget is used up is also told to the operator (ADR 0043).
  const stopStatus = publishWorkerStatus(
    redis,
    services.providerStatus,
    process.env.APP_VERSION ?? 'dev',
    async (providers) => {
      for (const { alert, once } of quotaAlerts(providers)) await raiseOperatorAlert(database.db, alert, once);
    },
  );
  // Alerts on Telegram (ADR 0043): the bot's commands and the delivery of the queued alerts.
  const stopTelegram = services.chat
    ? startTelegramLoops({
        channel: services.chat,
        accounts: new PostgresChatAccounts(database.db),
        queue: {
          due: (limit) => dueAlerts(database.db, limit),
          delivered: (id, outcome, error) => alertDelivered(database.db, id, outcome, error),
        },
        position: {
          get: async () => {
            const value = await redis.get(TELEGRAM_POSITION_KEY);
            return value === null ? undefined : Number(value);
          },
          set: async (updateId) => {
            await redis.set(TELEGRAM_POSITION_KEY, String(updateId));
          },
        },
        appUrl: config.appUrl,
        sleep: (ms) => systemClock.sleep(ms),
        warn: (message, error) => {
          log.warn(message, { error: errorText(error) });
        },
      })
    : undefined;
  const stopDepositSwaps = startDepositSwaps(
    database.db,
    {
      store: new PostgresDepositSwapStore(database.db),
      followers: services.depositSwapFollowers,
      coin: (asset) => services.swapCoins.book.coin(asset),
      clock: systemClock,
    },
    {
      store: new PostgresReferralStore(database.db),
      coin: (asset) => services.swapCoins.book.coin(asset),
      prices: services.swapPrices,
    },
    {
      store: new PostgresOwnSwapCostStore(database.db),
      readers: services.transactionCosts,
      coin: (asset) => services.swapCoins.book.coin(asset),
      prices: services.swapPrices,
    },
  );
  watchJobRuns(worker, QUEUE_NAME, database.db);
  watchJobRuns(history, HISTORY_QUEUE, database.db);
  history.on('failed', (job, error) => {
    log.warn('history step failed', { job: job?.name, error: errorText(error) });
  });
  history.on('error', (error) => {
    log.error('history worker error', { error: errorText(error) });
  });
  log.info('worker avviato', {
    snapshotMinutes: config.snapshotIntervalMs / 60_000,
    pricesMinutes: config.pricesIntervalMs / 60_000,
    providers: Object.entries(config.keys)
      .filter(([, key]) => key !== undefined)
      .map(([name]) => name),
    telegram: services.chat !== undefined,
    swapQuotes: swapComparison !== undefined,
  });

  const shutdown = async (signal: string): Promise<void> => {
    log.info('arresto del worker', { signal });
    stopStatus();
    stopTelegram?.();
    stopDepositSwaps();
    await worker.close();
    await lookups.close();
    await agents.close();
    await agentsQueue.close();
    await history.close();
    await stopSmartMoney();
    await stopAirdrops();
    await stopNews();
    await historyQueue.close();
    await queue.close();
    await redis.quit();
    await database.close();
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      shutdown(signal).then(
        () => process.exit(0),
        (error: unknown) => {
          log.error('arresto non pulito', { error: errorText(error) });
          process.exit(1);
        },
      );
    });
  }
}

main().catch((error: unknown) => {
  log.error('avvio del worker fallito', { error: errorText(error) });
  process.exit(1);
});
