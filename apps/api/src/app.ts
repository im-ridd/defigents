import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import {
  latestRunCurves,
  latestStrategyRuns,
  coinBasket,
  fundingTrial,
  fundingTrialCurves,
  fundingTrialLog,
  ichimokuTrial,
  openCoinBaskets,
  openIchimokuTrials,
  openPointsPlans,
  pointsPlan,
  recentCoinBaskets,
  recentIchimokuTrials,
  recentFundingTrials,
  recentPointsPlans,
  recentStrategyRuns,
  settledLimitProbes,
  startFundingTrial,
  stopFundingTrial,
  registerStrategyVersion,
  saveStrategyResults,
  setStrategyStage,
  strategyRun,
  strategyVersionRows,
  swapQuoteRounds,
  swapQuoteSummaries,
  type Database,
} from '@defigents/db';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { AccountRepository, type Profile } from './account/account-repository.ts';
import { AddressBookRepository } from './agents/address-book-repository.ts';
import { AddressBookService } from './agents/address-book.ts';
import { AgentsAccess } from './agents/agents-access.ts';
import { AgentsRepository } from './agents/agents-repository.ts';
import { AgentsService } from './agents/agents-service.ts';
import { noSigner, type Signer } from './agents/signer-client.ts';
import { SignerOperatorService } from './agents/signer-operator.ts';
import { OperationsRepository } from './agents/operations-repository.ts';
import { ArchAccountService } from './agents/arch-accounts.ts';
import { noArchGateway, type ArchGateway } from './agents/arch-gateway.ts';
import { ArchRepository } from './agents/arch-repository.ts';
import { noTransferNetwork, type TransferNetwork } from './agents/transfer-network.ts';
import { TransferService } from './agents/transfers.ts';
import { BotService } from './agents/bots.ts';
import { StrategyCatalog } from './agents/strategy-catalog.ts';
import { BtcSwingsReader } from './agents/btc-swings.ts';
import { BotsRepository } from './agents/bots-repository.ts';
import { LiveWalletService, noWalletLooker, type WalletLooker } from './agents/live-wallets.ts';
import { ValkeyEngineWaker } from './agents/engine-waker.ts';
import { noSwapQuoter, type SwapQuoter } from './agents/swap-quoter.ts';
import { SwapService } from './agents/swaps.ts';
import { SwapsRepository } from './agents/swaps-repository.ts';
import { quietWaker, TradingService, type EngineWaker } from './agents/trading.ts';
import { TradingRepository } from './agents/trading-repository.ts';
import { noVenueGateway, type VenueGateway } from './agents/venue-gateway.ts';
import { VenueAccountService } from './agents/venue-accounts.ts';
import { AccountService } from './account/account-service.ts';
import { TelegramRepository } from './alerts/telegram-repository.ts';
import { TelegramService } from './alerts/telegram-service.ts';
import { AuthService } from './auth/auth-service.ts';
import { CredentialService } from './auth/credential-service.ts';
import { DeviceLinkService } from './auth/device-link-service.ts';
import { InviteService } from './auth/invite-service.ts';
import type { FlowStore } from './auth/flows.ts';
import { AuthRepository } from './auth/repository.ts';
import { WebAuthn } from './auth/webauthn.ts';
import type { ApiConfig } from './config.ts';
import { VenueValuesRepository } from './portfolio/venue-values-repository.ts';
import { registerErrorHandling } from './http/errors.ts';
import { registerOriginGuard, registerSessionResolution } from './http/session.ts';
import { ActivityRepository } from './portfolio/activity-repository.ts';
import { ActivityService } from './portfolio/activity-service.ts';
import { EarnRepository } from './portfolio/earn-repository.ts';
import { EarnService } from './portfolio/earn-service.ts';
import { PositionsRepository } from './portfolio/positions-repository.ts';
import { PositionsService } from './portfolio/positions-service.ts';
import { AnalyticsService } from './portfolio/analytics-service.ts';
import { FeeRepository } from './portfolio/fee-repository.ts';
import { PnlRepository, priceIn, PriceNeeds } from './portfolio/pnl-repository.ts';
import { analyticsRoutes } from './routes/analytics-routes.ts';
import type { BackgroundReads } from './operator/background.ts';
import { BackupService, DiskBackupFolder } from './operator/backup-service.ts';
import { BacktestService, type BacktestLauncher } from './operator/backtest-service.ts';
import { CoinBasketService } from './operator/coin-basket-service.ts';
import { IchimokuService } from './operator/ichimoku-service.ts';
import { FundingTrialService, type FundingStepper } from './operator/funding-trial-service.ts';
import { PointsPlanService } from './operator/points-plan-service.ts';
import { StrategyResultsRepository } from './operator/strategy-results.ts';
import { StrategyService } from './operator/strategy-service.ts';
import { noDepositSwapAsker, type DepositSwapAsker } from './deposit-swaps/deposit-swap-quoter.ts';
import { DepositSwapRepository } from './deposit-swaps/deposit-swap-repository.ts';
import { DepositSwapService } from './deposit-swaps/deposit-swap-service.ts';
import { noOwnSwapGasReader, type OwnSwapGasReader } from './deposit-swaps/own-swap-gas.ts';
import { noDepositSwapSigner, type DepositSwapSigner } from './deposit-swaps/own-swap-signer.ts';
import { OwnSwapsService } from './deposit-swaps/own-swaps.ts';
import { SwapReferralRepository } from './deposit-swaps/swap-referral-repository.ts';
import { SwapReferralService } from './deposit-swaps/swap-referrals.ts';
import { EyeTestRepository } from './eye-test/eye-test-repository.ts';
import { EyeTestService } from './eye-test/eye-test-service.ts';
import { noChannelChecker, type ChannelChecker } from './news/channel-checker.ts';
import { NewsRepository } from './news/news-repository.ts';
import { NewsService } from './news/news-service.ts';
import { TradeIdeaRepository } from './trade-ideas/trade-idea-repository.ts';
import { TradeIdeaService } from './trade-ideas/trade-idea-service.ts';
import { SwapComparisonService } from './operator/swap-comparison-service.ts';
import { OperatorRepository } from './operator/operator-repository.ts';
import { operatorRoutes } from './routes/operator-routes.ts';
import { YieldSuggestionsService } from './portfolio/yield-suggestions-service.ts';
import { YieldsRepository } from './portfolio/yields-repository.ts';
import { ProtocolsRepository } from './portfolio/protocols-repository.ts';
import { depositSwapRoutes } from './routes/deposit-swap-routes.ts';
import { swapReferralRoutes } from './routes/swap-referral-routes.ts';
import { eyeTestRoutes } from './routes/eye-test-routes.ts';
import { tradeIdeaRoutes } from './routes/trade-idea-routes.ts';
import { newsRoutes } from './routes/news-routes.ts';
import { earnRoutes } from './routes/earn-routes.ts';
import { PortfolioRepository } from './portfolio/portfolio-repository.ts';
import { PortfolioService } from './portfolio/portfolio-service.ts';
import { ManualEntriesService } from './portfolio/manual-entries.ts';
import { ManualRepository } from './portfolio/manual-repository.ts';
import { noSnapshotTrigger, type SnapshotTrigger } from './portfolio/snapshot-trigger.ts';
import { manualRoutes } from './routes/manual-routes.ts';
import { airdropRoutes } from './routes/airdrop-routes.ts';
import { AirdropRepository } from './airdrops/airdrop-repository.ts';
import { AirdropService } from './airdrops/airdrop-service.ts';
import { AirdropAlertRepository } from './airdrops/airdrop-alert-repository.ts';
import { AirdropAlertService } from './airdrops/airdrop-alert-service.ts';
import { AirdropInboxRepository } from './airdrops/airdrop-inbox-repository.ts';
import { AirdropInboxService } from './airdrops/airdrop-inbox-service.ts';
import { AirdropRadarRepository } from './airdrops/airdrop-radar-repository.ts';
import { AirdropRadarService } from './airdrops/airdrop-radar-service.ts';
import { exchangeRoutes } from './routes/exchange-routes.ts';
import { ExchangeAccountsService } from './exchanges/exchange-accounts.ts';
import { noWalletLookups, type WalletLookups } from './portfolio/wallet-lookups.ts';
import { WalletRepository } from './portfolio/wallet-repository.ts';
import { accountRoutes } from './routes/account-routes.ts';
import { agentsRoutes } from './routes/agents-routes.ts';
import { authRoutes } from './routes/auth-routes.ts';
import { portfolioRoutes } from './routes/portfolio-routes.ts';
import { smartMoneyRoutes } from './routes/smart-money-routes.ts';
import { telegramRoutes } from './routes/telegram-routes.ts';
import { MarketRepository } from './smart-money/market-repository.ts';
import { MarketService } from './smart-money/market-service.ts';
import { PositioningRepository } from './smart-money/positioning-repository.ts';
import { PositioningService } from './smart-money/positioning-service.ts';
import { SmartMoneyRepository } from './smart-money/smart-money-repository.ts';
import { SmartMoneyService } from './smart-money/smart-money-service.ts';

export interface AppDeps {
  config: ApiConfig;
  db: Database;
  flows: FlowStore;
  /** Shared rate-limit counters across instances; in-memory when absent. */
  redis?: Redis;
  /** Asks the worker for an immediate snapshot of new wallets; absent = next scheduled round. */
  snapshotTrigger?: SnapshotTrigger;
  /** Name resolution and account checks through the worker; absent = not checked. */
  walletLookups?: WalletLookups;
  /** Queues, schedules and the worker's report for the admin page (ADR 0031); absent without Valkey. */
  background?: BackgroundReads;
  /** Hands backtests to the worker (Agents 4-5); absent without Valkey. */
  backtestLauncher?: BacktestLauncher;
  /** Has the worker step the simulated funding bots now (Agents 5-1); absent without Valkey. */
  fundingStepper?: FundingStepper;
  /** The same for the simulated baskets of coins (Agents 7). */
  basketStepper?: FundingStepper;
  /** And for the simulated Ichimoku on many coins (Agents 10). */
  ichimokuStepper?: FundingStepper;
  /** Asks the worker to read a newly followed address now (ADR 0032); absent = next round. */
  followKickoff?: () => Promise<void>;
  /** Asks the worker to read the pending airdrop posts now (A2); absent = next round. */
  airdropReadKickoff?: () => Promise<void>;
  /** A look at a public channel before it is added to the news (ADR 0066). */
  channelChecker?: ChannelChecker;
  /** A channel added to the news is read at once. */
  newsReadKickoff?: () => Promise<void>;
  /** Asks the worker to read the airdrop cards' facts now (A3); absent = next round. */
  airdropFactsKickoff?: () => Promise<void>;
  /** Asks the worker to read the wallets' trading on the cards' venues now (A5); absent = next round. */
  airdropVenuesKickoff?: () => Promise<void>;
  /** Asks the worker to read the points of the programs read by address now (A10); absent = next round. */
  airdropPointsKickoff?: () => Promise<void>;
  /** The signer of managed wallets (ADR 0039); absent = Agents shows it as unavailable. */
  signer?: Signer;
  /** The chains for transfers, through the worker (Agents 2); absent = transfers are unavailable. */
  transferNetwork?: TransferNetwork;
  /** Venues for managed wallets' accounts, through the worker (Agents 3-5); absent = unavailable. */
  venueGateway?: VenueGateway;
  /** The money of managed wallets on Arch (Agents 9-6a), through the worker. */
  archGateway?: ArchGateway;
  /** Tells the engine of new orders (Agents 3-6b); absent = Valkey when there is one, else nobody (it polls). */
  engineWaker?: EngineWaker;
  /** Quotes of swaps through the worker (Agents 3-8b); absent = swaps are unavailable. */
  swapQuoter?: SwapQuoter;
  /** The services of the Swap page, asked through the worker (ADR 0056). */
  depositSwapAsker?: DepositSwapAsker;
  /** The signer's deposit addresses, and the gas of their wallet (ADR 0063). */
  depositSwapSigner?: DepositSwapSigner;
  ownSwapGas?: OwnSwapGasReader;
  /** Live looks at managed wallets through the worker (ADR 0052); absent = pages show the last snapshot. */
  walletLooker?: WalletLooker;
  /** Clock override for tests. */
  now?: () => Date;
  /** Tests do not wait for a chain. */
  sleep?: (ms: number) => Promise<void>;
}

const BODY_LIMIT = 64 * 1024;
/** A fee is valued at a price at most this old (the daily prices have gaps). */
const FEE_PRICE_AGE_MS = 4 * 86_400_000;

/** Builds the HTTP API with every dependency injected (no I/O happens here). */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  /** The test clock, handed to every service that reads the time. */
  const clock = deps.now ? { now: deps.now } : {};
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    },
    trustProxy: config.trustProxy,
    bodyLimit: BODY_LIMIT,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  // JSON only: a cross-site HTML form cannot produce it, which closes classic CSRF.
  app.removeContentTypeParser('text/plain');

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    // A page open on a wallet asks about a hundred times a minute, and a phone and a computer share an address.
    max: 900,
    timeWindow: '1 minute',
    ...(deps.redis ? { redis: deps.redis, nameSpace: 'ratelimit:' } : {}),
  });
  if (config.exposeOpenApi) {
    await app.register(swagger, {
      openapi: { info: { title: 'DeFiGents API', version: '0.0.0' } },
      transform: jsonSchemaTransform,
    });
  }

  const authDeps = {
    repo: new AuthRepository(deps.db),
    flows: deps.flows,
    webauthn: new WebAuthn({ ...config.relyingParty, origin: config.webOrigin }),
    policy: config.session,
    ...clock,
  };
  const auth = new AuthService(authDeps);
  const credentials = new CredentialService(authDeps);
  const invites = new InviteService({ ...authDeps, webOrigin: config.webOrigin });
  const deviceLinks = new DeviceLinkService({ ...authDeps, webOrigin: config.webOrigin });
  const accountRepository = new AccountRepository(deps.db);
  const account = new AccountService(accountRepository);
  const telegram = new TelegramService({
    links: new TelegramRepository(deps.db),
    bot: config.telegramBot,
    policy: config.session,
    now: deps.now,
  });
  const portfolioRepository = new PortfolioRepository(deps.db);
  const activityRepository = new ActivityRepository(deps.db);
  const pnlRepository = new PnlRepository(deps.db);
  const feeRepository = new FeeRepository(deps.db);
  const activity = new ActivityService({
    activity: activityRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    walletLabels: (ctx, scope) => portfolioRepository.walletLabels(ctx, scope),
    latestPrices: (ids) => portfolioRepository.latestPrices(ids),
  });
  const earnRepository = new EarnRepository(deps.db);
  const yieldsRepository = new YieldsRepository(deps.db);
  const protocolsRepository = new ProtocolsRepository(deps.db);
  const earn = new EarnService({
    earn: earnRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    walletLabels: (ctx, scope) => portfolioRepository.walletLabels(ctx, scope),
    latestPrices: (ids) => portfolioRepository.latestPrices(ids),
    chainNames: () => portfolioRepository.chainNames(),
    ...clock,
  });
  const positions = new PositionsService({
    positions: new PositionsRepository(deps.db),
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    walletLabels: (ctx, scope) => portfolioRepository.walletLabels(ctx, scope),
    latestPrices: (ids) => portfolioRepository.latestPrices(ids),
    assetMeta: (ids) => portfolioRepository.assetMeta(ids),
    chainNames: () => portfolioRepository.chainNames(),
    income: (ctx, from, scope) => earnRepository.rewards(ctx, from, scope),
    pools: (chainIds) => yieldsRepository.pools(chainIds),
    ...clock,
  });
  const walletRepository = new WalletRepository(deps.db);
  const portfolio = new PortfolioService({
    wallets: walletRepository,
    portfolio: portfolioRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    trigger: deps.snapshotTrigger ?? noSnapshotTrigger,
    lookups: deps.walletLookups ?? noWalletLookups,
    policy: config.session,
    venues: new VenueValuesRepository(deps.db, config.venueNetwork),
    isOperator: async (userId) => (await accountRepository.profile(userId))?.operator === true,
    ...clock,
  });

  const trigger = deps.snapshotTrigger ?? noSnapshotTrigger;
  const manualEntries = new ManualEntriesService({
    entries: new ManualRepository(deps.db),
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    latestPrices: (ids) => portfolioRepository.latestPrices(ids),
    // The worker prices the coin now and fills its past prices from the date entered.
    requestPastPrices: (tenantId) => trigger.refresh({ tenantId }),
    newId: () => randomUUID(),
  });
  const exchangeAccounts = new ExchangeAccountsService({
    db: deps.db,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    sealKey: config.exchangeSealKey,
    policy: config.session,
    requestCheck: (ref) => trigger.checkExchange(ref),
    newId: () => randomUUID(),
    ...clock,
  });
  const suggestions = new YieldSuggestionsService({
    portfolio: (session, tenantId, scope) => portfolio.portfolio(session, tenantId, { scope, includeHidden: false }),
    positions: (session, tenantId, scope) => positions.list(session, tenantId, scope),
    offers: () => yieldsRepository.offers(),
    campaigns: () => yieldsRepository.campaigns(),
    logos: (assetIds, symbols) => yieldsRepository.logos(assetIds, symbols),
    chainNames: () => portfolioRepository.chainNames(),
    protocols: () => protocolsRepository.infos(),
    preferences: {
      list: (ctx) => protocolsRepository.preferences(ctx),
      set: (ctx, protocol, choice) => protocolsRepository.set(ctx, protocol, choice),
      remove: (ctx, protocol) => protocolsRepository.remove(ctx, protocol),
    },
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    ...clock,
  });

  const analytics = new AnalyticsService({
    portfolio: (session, tenantId, scope) => portfolio.portfolio(session, tenantId, { scope, includeHidden: false }),
    positions: (session, tenantId, scope) => positions.list(session, tenantId, scope),
    walletFamilies: async (session, tenantId) =>
      new Map((await portfolio.listWallets(session, tenantId)).map((w) => [w.id, w.family])),
    ownAddresses: async (session, tenantId) =>
      new Set((await portfolio.listWallets(session, tenantId)).map((w) => w.address.toLowerCase())),
    pnl: {
      ledger: (ctx, scope) => pnlRepository.ledger(ctx, scope),
      firstSeen: (ctx, scope, assetIds) => pnlRepository.firstSeen(ctx, scope, assetIds),
      current: (ctx, scope) => portfolioRepository.current(ctx, scope),
      decimals: (ids) => portfolioRepository.assetDecimals(ids),
      spam: async (ids) =>
        new Set([...(await portfolioRepository.assetMeta(ids))].filter(([, m]) => m.spam === true).map(([id]) => id)),
      latestPrices: (ids) => portfolioRepository.latestPrices(ids),
      priceSeries: (needs) => pnlRepository.priceSeries(needs),
    },
    fees: (ctx, scope) => feeRepository.fees(ctx, scope),
  });

  const lookups = deps.walletLookups ?? noWalletLookups;
  const smartMoneyRepository = new SmartMoneyRepository(deps.db);
  const smartMoney = new SmartMoneyService({
    repository: smartMoneyRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    assetMeta: (ids) => portfolioRepository.assetMeta(ids),
    chainNames: () => portfolioRepository.chainNames(),
    traderAccount: (address) => lookups.traderAccount(address),
    kickoff: deps.followKickoff ?? (() => Promise.resolve()),
  });
  const positioning = new PositioningService({
    positioning: new PositioningRepository(deps.db),
    smartMoney: smartMoneyRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    assetMeta: (ids) => portfolioRepository.assetMeta(ids),
  });
  const market = new MarketService({
    market: new MarketRepository(deps.db),
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    assetMeta: (ids) => portfolioRepository.assetMeta(ids),
  });

  registerErrorHandling(app);
  registerOriginGuard(app, config.webOrigin);
  const airdropRepository = new AirdropRepository(deps.db);
  const airdrops = new AirdropService({
    airdrops: airdropRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    refreshFacts: deps.airdropFactsKickoff,
    refreshVenues: deps.airdropVenuesKickoff,
    refreshPoints: deps.airdropPointsKickoff,
    feePrices: async (fees) => {
      const needs = new PriceNeeds();
      for (const fee of fees) needs.add(fee.feeAssetId, fee.ts);
      const [decimals, series] = await Promise.all([
        portfolioRepository.assetDecimals([...new Set(fees.map((fee) => fee.feeAssetId))]),
        pnlRepository.priceSeries(needs),
      ]);
      return { decimals, priceAt: (assetId, at) => priceIn(series.get(assetId), at.getTime(), FEE_PRICE_AGE_MS) };
    },
    ...clock,
  });
  const airdropInbox = new AirdropInboxService({
    inbox: new AirdropInboxRepository(deps.db),
    isCurator: (userId) => airdropRepository.isCurator(userId),
    readPosts: deps.airdropReadKickoff,
    refreshFacts: deps.airdropFactsKickoff,
  });
  const airdropRadar = new AirdropRadarService({
    radar: new AirdropRadarRepository(deps.db),
    isCurator: (userId) => airdropRepository.isCurator(userId),
  });
  const airdropAlerts = new AirdropAlertService({
    alerts: new AirdropAlertRepository(deps.db),
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    chainNames: () => portfolioRepository.chainNames(),
    ...clock,
  });
  const agentsRepository = new AgentsRepository(deps.db);
  const signer = deps.signer ?? noSigner;
  const agents = new AgentsService({
    repository: agentsRepository,
    signer,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    policy: config.session,
    newId: () => randomUUID(),
    trigger,
    ...clock,
  });
  const agentsAccess = new AgentsAccess({
    repository: agentsRepository,
    membershipRole: (userId, tenantId) => accountRepository.membershipRole(userId, tenantId),
    policy: config.session,
    now: deps.now ?? (() => new Date()),
  });
  const addressBook = new AddressBookService({
    repository: new AddressBookRepository(deps.db),
    access: agentsAccess,
    ...clock,
  });
  const transfers = new TransferService({
    operations: new OperationsRepository(deps.db),
    agents: agentsRepository,
    access: agentsAccess,
    signer,
    network: deps.transferNetwork ?? noTransferNetwork,
    venueNetwork: config.venueNetwork,
    ...clock,
  });
  const venueAccounts = new VenueAccountService({
    operations: new OperationsRepository(deps.db),
    agents: agentsRepository,
    access: agentsAccess,
    signer,
    gateway: deps.venueGateway ?? noVenueGateway,
    arch: deps.archGateway ?? noArchGateway,
    transfers,
    chains: deps.transferNetwork ?? noTransferNetwork,
    network: config.venueNetwork,
    ...clock,
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  });
  const arch = new ArchAccountService({
    repository: new ArchRepository(deps.db),
    operations: new OperationsRepository(deps.db),
    agents: agentsRepository,
    access: agentsAccess,
    signer,
    arch: deps.archGateway ?? noArchGateway,
    venues: deps.venueGateway ?? noVenueGateway,
    transfers,
  });
  const engineWaker = deps.engineWaker ?? (deps.redis ? new ValkeyEngineWaker(deps.redis) : quietWaker);
  const trading = new TradingService({
    repository: new TradingRepository(deps.db),
    agents: agentsRepository,
    access: agentsAccess,
    signer,
    gateway: deps.venueGateway ?? noVenueGateway,
    waker: engineWaker,
    network: config.venueNetwork,
    ...clock,
  });
  const swaps = new SwapService({
    repository: new SwapsRepository(deps.db),
    agents: agentsRepository,
    access: agentsAccess,
    quoter: deps.swapQuoter ?? noSwapQuoter,
    waker: engineWaker,
    ...clock,
  });
  const liveWallets = new LiveWalletService({
    access: agentsAccess,
    readersOf: (ctx, managedWalletId) => walletRepository.readersOf(ctx, managedWalletId),
    looker: deps.walletLooker ?? noWalletLooker,
    ...clock,
  });
  const ownedBy = (profile: Profile): string[] => profile.tenants.filter((t) => t.role === 'owner').map((t) => t.id);
  const ownWorkspaces = async (userId: string): Promise<string[]> => {
    const profile = await accountRepository.profile(userId);
    return profile ? ownedBy(profile) : [];
  };
  const operatorWorkspaces = async (userId: string): Promise<string[] | undefined> => {
    const profile = await accountRepository.profile(userId);
    return profile?.operator ? ownedBy(profile) : undefined;
  };
  const signerOperator = new SignerOperatorService({
    signer,
    operatorWorkspaces,
    audit: (userId, tenantIds, event) => agentsRepository.auditPlatform(userId, tenantIds, event),
    policy: config.session,
    ...clock,
  });
  const backups = new BackupService({
    folder: config.backupDir === undefined ? undefined : new DiskBackupFolder(config.backupDir),
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    policy: config.session,
    ...clock,
  });
  const strategyCatalog = new StrategyCatalog({
    rows: () => strategyVersionRows(deps.db),
    register: (strategy, version, definition) => registerStrategyVersion(deps.db, strategy, version, definition),
  });
  // When the database does not answer yet, a new version reads as a draft and its first step registers it.
  app.addHook('onReady', () =>
    strategyCatalog.register().catch((error: unknown) => {
      app.log.warn({ err: error }, 'strategies not registered');
    }),
  );
  const strategyResults = new StrategyResultsRepository(deps.db);
  const strategies = new StrategyService({
    catalog: strategyCatalog,
    figures: (ctx) => strategyResults.figures(ctx),
    backtests: () => latestStrategyRuns(deps.db),
    botDays: (ctx, strategy, version) => strategyResults.days(ctx, strategy, version),
    backtestCurves: (strategy, version) => latestRunCurves(deps.db, strategy, version),
    setStage: (userId, change) => setStrategyStage(deps.db, userId, change),
    saveResults: (userId, strategy, version, results) =>
      saveStrategyResults(deps.db, userId, strategy, version, results),
    operatorWorkspaces,
    audit: (userId, tenantIds, event) => agentsRepository.auditPlatform(userId, tenantIds, event),
    policy: config.session,
    ...clock,
  });
  const bots = new BotService({
    repository: new BotsRepository(deps.db),
    access: agentsAccess,
    waker: engineWaker,
    venue: trading,
    catalog: strategyCatalog,
    btcSwings: new BtcSwingsReader(deps.db),
    operatorWorkspaces,
    ...clock,
  });
  const backtests = new BacktestService({
    runs: {
      recent: (limit) => recentStrategyRuns(deps.db, limit),
      one: (id) => strategyRun(deps.db, id),
    },
    catalog: strategyCatalog,
    launcher: deps.backtestLauncher,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  // Trials, points plans, baskets of coins and Ichimoku share their tables: only which rows each one sees differs.
  const fundingRows = {
    curve: (id: string) => fundingTrialCurves(deps.db, [id]),
    log: (id: string, limit: number) => fundingTrialLog(deps.db, id, limit),
    start: (id: string, config: unknown) => startFundingTrial(deps.db, id, config),
    stop: (id: string) => stopFundingTrial(deps.db, id),
  };
  const fundingTrials = new FundingTrialService({
    trials: {
      ...fundingRows,
      recent: (limit) => recentFundingTrials(deps.db, limit),
      one: (id) => fundingTrial(deps.db, id),
      orders: (since) => settledLimitProbes(deps.db, since),
    },
    stepper: deps.fundingStepper,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  const pointsPlans = new PointsPlanService({
    plans: {
      ...fundingRows,
      recent: (limit) => recentPointsPlans(deps.db, limit),
      open: () => openPointsPlans(deps.db),
      one: (id) => pointsPlan(deps.db, id),
    },
    stepper: deps.fundingStepper,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  const coinBaskets = new CoinBasketService({
    baskets: {
      ...fundingRows,
      recent: (limit) => recentCoinBaskets(deps.db, limit),
      open: () => openCoinBaskets(deps.db),
      one: (id) => coinBasket(deps.db, id),
    },
    stepper: deps.basketStepper,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  const ichimoku = new IchimokuService({
    trials: {
      ...fundingRows,
      recent: (limit) => recentIchimokuTrials(deps.db, limit),
      open: () => openIchimokuTrials(deps.db),
      one: (id) => ichimokuTrial(deps.db, id),
    },
    stepper: deps.ichimokuStepper,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  const swapComparison = new SwapComparisonService({
    quotes: { rounds: () => swapQuoteRounds(deps.db), summaries: () => swapQuoteSummaries(deps.db) },
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
  });
  const depositSwapRepository = new DepositSwapRepository(deps.db);
  const ownSwaps = new OwnSwapsService({
    repository: depositSwapRepository,
    signer: deps.depositSwapSigner ?? noDepositSwapSigner,
    gas: deps.ownSwapGas ?? noOwnSwapGasReader,
    operatorWorkspaces,
    audit: (userId, tenantIds, event) => agentsRepository.auditPlatform(userId, tenantIds, event),
    policy: config.session,
    ...clock,
  });
  const depositSwaps = new DepositSwapService({
    own: ownSwaps,
    asker: deps.depositSwapAsker ?? noDepositSwapAsker,
    logos: (ids) => portfolioRepository.assetMeta(ids),
    repository: depositSwapRepository,
    ownWorkspaces,
    operatorWorkspaces,
    audit: (userId, tenantIds, event) => agentsRepository.auditPlatform(userId, tenantIds, event),
    policy: config.session,
    ...clock,
  });
  const swapReferrals = new SwapReferralService({
    repository: new SwapReferralRepository(deps.db),
    coins: () => depositSwapRepository.coins(),
    ownWorkspaces,
    operatorWorkspaces,
    audit: (userId, tenantIds, event) => agentsRepository.auditPlatform(userId, tenantIds, event),
    policy: config.session,
    ...clock,
  });
  const eyeTest = new EyeTestService({
    repository: new EyeTestRepository(deps.db),
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
  });
  const tradeIdeas = new TradeIdeaService({
    repository: new TradeIdeaRepository(deps.db),
    gateway: deps.venueGateway ?? noVenueGateway,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  const news = new NewsService({
    repository: new NewsRepository(deps.db),
    checker: deps.channelChecker ?? noChannelChecker,
    readNow: deps.newsReadKickoff,
    isOperator: async (userId) => (await operatorWorkspaces(userId)) !== undefined,
    ...clock,
  });
  registerSessionResolution(app, auth);

  await app.register(authRoutes({ auth, deviceLinks }, config.authRateLimitPerMinute), { prefix: '/api' });
  await app.register(accountRoutes({ auth, credentials, account, invites, deviceLinks }), { prefix: '/api' });
  await app.register(telegramRoutes(telegram), { prefix: '/api' });
  await app.register(portfolioRoutes(portfolio, activity), { prefix: '/api' });
  await app.register(analyticsRoutes(analytics), { prefix: '/api' });
  await app.register(
    operatorRoutes({
      repository: new OperatorRepository(deps.db),
      background: deps.background,
      apiVersion: process.env.APP_VERSION ?? 'dev',
      backups,
      backtests,
      strategies,
      fundingTrials,
      pointsPlans,
      coinBaskets,
      ichimoku,
      swapComparison,
    }),
    { prefix: '/api' },
  );
  await app.register(depositSwapRoutes(depositSwaps, ownSwaps), { prefix: '/api' });
  await app.register(swapReferralRoutes(swapReferrals), { prefix: '/api' });
  await app.register(eyeTestRoutes(eyeTest), { prefix: '/api' });
  await app.register(tradeIdeaRoutes(tradeIdeas), { prefix: '/api' });
  await app.register(newsRoutes(news), { prefix: '/api' });
  await app.register(earnRoutes(earn, positions, suggestions), { prefix: '/api' });
  await app.register(manualRoutes(manualEntries), { prefix: '/api' });
  await app.register(exchangeRoutes(exchangeAccounts), { prefix: '/api' });
  await app.register(
    agentsRoutes({
      agents,
      addressBook,
      operator: signerOperator,
      transfers,
      venueAccounts,
      arch,
      trading,
      swaps,
      bots,
      liveWallets,
    }),
    {
      prefix: '/api',
    },
  );
  await app.register(smartMoneyRoutes(smartMoney, positioning, market), { prefix: '/api' });
  await app.register(airdropRoutes({ airdrops, inbox: airdropInbox, alerts: airdropAlerts, radar: airdropRadar }), {
    prefix: '/api',
  });
  app.get(
    '/api/health',
    { config: { rateLimit: false }, schema: { response: { 200: z.object({ status: z.literal('ok') }) } } },
    () => ({ status: 'ok' as const }),
  );
  if (config.exposeOpenApi) app.get('/api/openapi.json', { schema: { hide: true } }, () => app.swagger());

  return app;
}
