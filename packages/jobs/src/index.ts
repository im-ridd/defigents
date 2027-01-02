import { z } from 'zod';

/**
 * Contract of the background jobs (ADR 0008): the worker consumes them, the API may produce
 * `snapshot-wallet` right after a wallet is added, so the user does not wait for the next round.
 */
export const PORTFOLIO_QUEUE = 'portfolio';

export const JOB = {
  planSnapshots: 'plan-snapshots',
  snapshotWallet: 'snapshot-wallet',
  refreshPrices: 'refresh-prices',
  /** The user asked for fresh data (the refresh button): balances, prices, new transactions. */
  refreshWorkspace: 'refresh-workspace',
  /** An exchange account just added: what its key may do (Fase 8a, ADR 0027). */
  checkExchange: 'check-exchange',
} as const;

export const walletRefSchema = z.object({ tenantId: z.uuid(), walletId: z.uuid() });
export type WalletJobData = z.infer<typeof walletRefSchema>;

/**
 * A wallet's snapshot. `discover`: look for holdings on every network of its family now, dormant
 * ones included, even if the periodic search is not due (the refresh button).
 */
export const snapshotJobSchema = walletRefSchema.extend({ discover: z.boolean().optional() });
export type SnapshotJobData = z.infer<typeof snapshotJobSchema>;

export const exchangeAccountRefSchema = z.object({ tenantId: z.uuid(), accountId: z.uuid() });
export type ExchangeAccountRef = z.infer<typeof exchangeAccountRefSchema>;

export function exchangeCheckJobId(accountId: string): string {
  return `check-exchange-${accountId}`;
}

/** A manual refresh of a workspace, or of one of its wallets. */
export const refreshRequestSchema = z.object({ tenantId: z.uuid(), walletId: z.uuid().optional() });
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;

/** One pending manual refresh per workspace: a second click while the first waits is ignored. */
export function refreshJobId(tenantId: string): string {
  return `refresh-${tenantId}`;
}

/** One pending snapshot per wallet: a second request while the first waits is ignored. */
export function snapshotJobId(walletId: string): string {
  return `snapshot-${walletId}`;
}

/**
 * Lookups the API asks the worker for while a user adds a wallet (ADR 0016): the worker holds the
 * provider keys. Request/response over a dedicated queue, so they never wait behind snapshots.
 */
export const LOOKUP_QUEUE = 'lookups';

export const LOOKUP_JOB = {
  resolveName: 'resolve-name',
  accountsExist: 'accounts-exist',
  /** A trader's Hyperliquid account read now (positions and curves), for a page of someone not followed. */
  traderAccount: 'trader-account',
  /** What each service would deliver for a swap with a deposit address, asked by the Swap page (ADR 0056). */
  quoteDepositSwap: 'quote-deposit-swap',
  /** Makes the deposit address of a swap the user confirmed (ADR 0056). */
  openDepositSwap: 'open-deposit-swap',
  /** What a swap through an address of ours would give, before the signer opens one (ADR 0063). */
  agreeOwnSwap: 'agree-own-swap',
  /** Tokens that no list of the Swap page has, searched by name or contract (docs/piani/fase-swap-4.md). */
  findSwapTokens: 'find-swap-tokens',
  /** Keeps the one the user picked among the coins of the page. */
  keepSwapToken: 'keep-swap-token',
  /** Our fee that the services of the Swap page hold until we withdraw it (docs/piani/fase-swap-6.md). */
  swapFeesHeld: 'swap-fees-held',
  /** A public channel as it is now, before it is read for the news (ADR 0066). */
  previewChannel: 'preview-channel',
} as const;

export const resolveNameData = z.object({ name: z.string().trim().min(1).max(200) });
export type ResolveNameData = z.infer<typeof resolveNameData>;

/** `unsupported`: no resolver for that name service; `not-found`: nobody registered the name. */
export const resolveNameResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('resolved'), namespace: z.string(), address: z.string() }),
  z.object({ status: z.literal('not-found') }),
  z.object({ status: z.literal('unsupported') }),
]);
export type ResolveNameResult = z.infer<typeof resolveNameResult>;

export const accountsExistData = z.object({ name: z.string().trim().min(1).max(64) });
export type AccountsExistData = z.infer<typeof accountsExistData>;

/** Per family (`steem`, `hive`): whether the account exists; `null` when no node answered. */
export const accountsExistResult = z.object({ exists: z.record(z.string(), z.boolean().nullable()) });
export type AccountsExistResult = z.infer<typeof accountsExistResult>;

export const traderAccountData = z.object({ address: z.string().regex(/^0x[0-9a-f]{40}$/) });
export type TraderAccountData = z.infer<typeof traderAccountData>;

/** Exact decimals as strings (ADR 0003). */
const exactDecimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);

export const perpPositionResult = z.object({
  /** `venue:hyperliquid/perp:BTC`. */
  asset: z.string(),
  side: z.enum(['long', 'short']),
  size: exactDecimal,
  entryPrice: exactDecimal.nullable(),
  value: exactDecimal,
  unrealizedPnl: exactDecimal,
  leverage: exactDecimal.nullable(),
  liquidationPrice: exactDecimal.nullable(),
});
export type PerpPositionResult = z.infer<typeof perpPositionResult>;

/** `[ms, accountValue, pnl]`, as the followed addresses' curves are stored. */
export const curvePointResult = z.tuple([z.number().int(), exactDecimal, exactDecimal]);

export const traderAccountResult = z.object({
  accountValue: exactDecimal,
  positions: z.array(perpPositionResult),
  /** Per window: `day`, `week`, `month`, `allTime`. */
  curves: z.record(z.string(), z.array(curvePointResult)),
});
export type TraderAccountResult = z.infer<typeof traderAccountResult>;

/**
 * Transaction history (Fase 4, ADR 0017): its own queue, so long backfills never delay snapshots.
 * `plan-history` runs on a schedule; each `sync-history` is one bounded step for a wallet and chain.
 */
export const HISTORY_QUEUE = 'history';

export const HISTORY_JOB = {
  plan: 'plan-history',
  sync: 'sync-history',
  /** Past daily prices of the assets moved, for the value of the portfolio in the past (block 4d). */
  backfillPrices: 'backfill-prices',
  /** Yields of DeFi pools (block 3d). */
  refreshYields: 'refresh-yields',
  /** Facts about DeFi protocols, for the risk tiers of the suggestions (block 3e-2). */
  refreshProtocols: 'refresh-protocols',
  /** Price candles of the coin charts (ADR 0021). */
  refreshCandles: 'refresh-candles',
  /** The open candles of the exchange, every minute: the coin's price follows the market. */
  refreshLiveCandles: 'refresh-live-candles',
  /** Incentive campaigns of Merkl (block 3h). */
  refreshCampaigns: 'refresh-campaigns',
  /** Deposit pages of the yield pools, a batch per run (ADR 0036). */
  refreshPoolLinks: 'refresh-pool-links',
  /** The strategies' market candles, a few pages a run, forward and back (Agents 4-4). */
  refreshMarketCandles: 'refresh-market-candles',
  /** The strategies' markets' past funding, a few pages a run (Agents 4-4). */
  refreshFundingHistory: 'refresh-funding-history',
  /** A backtest of a strategy of the catalog, asked from the operator page (Agents 4-5). */
  runBacktest: 'run-backtest',
  /** A step of the simulated funding bots: every hour, and at once after a start or a stop (Agents 5-1). */
  stepFundingTrials: 'step-funding-trials',
  /** A step of the simulated baskets of coins: every hour, and at once after a start or a stop (Agents 7). */
  stepCoinBaskets: 'step-coin-baskets',
  /** A step of the simulated Ichimoku on many coins: every hour, and at once after a start or a stop (Agents 10). */
  stepIchimoku: 'step-ichimoku',
  /** Looks for trade ideas at every closed candle, and follows the open ones (Agents 14, ADR 0064). */
  findTradeIdeas: 'find-trade-ideas',
  /** Limit orders simulated on the pairs of the funding bots (Agents 5-2). */
  probeLimitOrders: 'probe-limit-orders',
  /** The hourly quotes of the swap services, for the week of their comparison (ADR 0056). */
  recordSwapQuotes: 'record-swap-quotes',
  /** The coins of the Swap page, from the lists of the services: once a day (ADR 0065). */
  refreshSwapCoins: 'refresh-swap-coins',
} as const;

/** The step asked after a trial's start or stop: one each, so none is dropped behind a running one. */
export function fundingStepJobId(trialId: string, after: 'start' | 'stop'): string {
  return `funding-trial-${after}-${trialId}`;
}

export function basketStepJobId(basketId: string, after: 'start' | 'stop'): string {
  return `coin-basket-${after}-${basketId}`;
}

export function ichimokuStepJobId(trialId: string, after: 'start' | 'stop'): string {
  return `ichimoku-${after}-${trialId}`;
}

const isoTime = z.iso.datetime({ offset: true });

/**
 * A backtest to run (Agents 4-5, ADR 0044): a strategy of the catalog (its latest version unless
 * one is given), the bot's parameters, the period and, optionally, where its verification starts
 * (the last 30% otherwise). The worker records the run under `runId` in `strategy_runs`.
 */
export const backtestRequestSchema = z.object({
  runId: z.uuid(),
  strategy: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
  version: z.number().int().min(1).optional(),
  market: z.string().regex(/^[A-Za-z0-9:]{1,32}$/),
  budget: z.string().regex(/^\d+(\.\d+)?$/),
  risk: z.enum(['low', 'medium', 'high']).optional(),
  sides: z.enum(['long', 'short', 'both']).optional(),
  from: isoTime,
  verifyFrom: isoTime.optional(),
  to: isoTime,
});
export type BacktestRequest = z.infer<typeof backtestRequestSchema>;

export function backtestJobId(runId: string): string {
  return `backtest-${runId}`;
}

export const historyRefSchema = z.object({
  tenantId: z.uuid(),
  walletId: z.uuid(),
  chainId: z.string().min(3).max(80),
});
export type HistoryJobData = z.infer<typeof historyRefSchema>;

/** One pending step per wallet and chain (BullMQ ids cannot contain ":", CAIP-2 ids do). */
export function historyJobId(data: HistoryJobData): string {
  return `history-${data.walletId}-${data.chainId.replaceAll(':', '_')}`;
}

/**
 * Smart money (ADR 0032): the followed addresses are read on their own queues, so they never wait
 * behind the portfolio; the discovery (leaderboard, analysis of the candidates, smart money lists)
 * on another, so its long reads never delay the followed ones.
 */
export const SMART_MONEY_QUEUE = 'smart-money';
export const DISCOVERY_QUEUE = 'smart-money-discovery';
/** Followed wallets on EVM chains: Alchemy's pace, apart from Hyperliquid's every-minute reads. */
export const FOLLOWED_EVM_QUEUE = 'smart-money-evm';

export const SMART_MONEY_JOB = {
  /** Open positions of every followed address (every minute). */
  readPositions: 'read-followed-positions',
  /** New fills of every followed address, as moves (every 2 minutes). */
  readFills: 'read-followed-fills',
  /** Account curves of every followed address (every hour). */
  readCurves: 'read-followed-curves',
  /** The venue's leaderboard, filtered into the candidates (every day). */
  refreshCandidates: 'refresh-trader-candidates',
  /** A few candidates analysed at a time, so the day's analysis is spread out. */
  analyzeCandidates: 'analyze-trader-candidates',
  /** Open positions of the best candidates and their positioning per coin (every 15 minutes). */
  readPositioning: 'read-top-positioning',
  /** Market context of Hyperliquid: prices, funding, open interest (every 15 minutes, ADR 0034). */
  readMarketFast: 'read-market-fast',
  /** Market context of the other sources and the regime (every hour, ADR 0034). */
  readMarketHourly: 'read-market-hourly',
  /** The market signals active now, recorded to measure them (every hour, SM-2d). */
  recordMarketSignals: 'record-market-signals',
  /** Smart money lists of paid providers (Nansen), once a day. */
  refreshSmartLists: 'refresh-smart-money-lists',
  /** EVM chains where the followed addresses are active (each once a day). */
  discoverEvmChains: 'discover-followed-chains',
  /** One history step per chain of every followed address (every 15 minutes). */
  readEvmMoves: 'read-followed-evm-moves',
  /** EVM balances of the followed addresses (every hour). */
  readEvmBalances: 'read-followed-evm-balances',
} as const;

/**
 * What the API adds once when a workspace follows a new address, so its page does not wait for the
 * next round: its chains, then its EVM moves and balances, and its Hyperliquid curves. A job the
 * worker cannot run (a key missing) is skipped.
 */
export const FOLLOW_KICKOFF: readonly { readonly queue: string; readonly job: string }[] = [
  { queue: FOLLOWED_EVM_QUEUE, job: SMART_MONEY_JOB.discoverEvmChains },
  { queue: FOLLOWED_EVM_QUEUE, job: SMART_MONEY_JOB.readEvmMoves },
  { queue: FOLLOWED_EVM_QUEUE, job: SMART_MONEY_JOB.readEvmBalances },
  { queue: SMART_MONEY_QUEUE, job: SMART_MONEY_JOB.readCurves },
];

/**
 * Follows within the same few seconds share one kickoff of each kind: its id names the window, and
 * it waits for the window's end. A follow after that gets a new one, never a job already running.
 */
export const KICKOFF_WINDOW_MS = 10_000;

export function kickoffSchedule(job: string, now: number): { jobId: string; delay: number } {
  const window = Math.floor(now / KICKOFF_WINDOW_MS);
  return { jobId: `kickoff-${job}-${String(window)}`, delay: (window + 1) * KICKOFF_WINDOW_MS - now + 1000 };
}

/**
 * What the worker tells the admin page every minute (ADR 0031), kept in Valkey for a few minutes:
 * when it started, its version and how each external service's calls are going. A missing key
 * means the worker is not running.
 */
export const WORKER_STATUS_KEY = 'operator:worker-status';
export const WORKER_STATUS_TTL_SECONDS = 300;

export const workerStatusSchema = z.object({
  at: z.iso.datetime(),
  startedAt: z.iso.datetime(),
  version: z.string(),
  providers: z.array(
    z.object({
      service: z.string(),
      breaker: z.enum(['closed', 'open', 'half-open']),
      calls: z.number().int().nonnegative(),
      failures: z.number().int().nonnegative(),
      lastFailure: z.object({ at: z.iso.datetime(), kind: z.string(), message: z.string() }).nullable(),
      quota: z.array(
        z.object({
          period: z.enum(['day', 'month']),
          used: z.number().int().nonnegative(),
          limit: z.number().int().nonnegative(),
        }),
      ),
    }),
  ),
});
export type WorkerStatus = z.infer<typeof workerStatusSchema>;

/**
 * The airdrop inbox (Fase 2 A2, ADR 0037): the curated channel read every 30 minutes and its posts
 * read by the language model, a few at a time. The API asks for a reading at once when the operator
 * pastes a post.
 */
export const AIRDROP_QUEUE = 'airdrops';

export const AIRDROP_JOB = {
  /** New posts of the channel, then the pending posts read by the model. */
  readChannel: 'read-airdrop-channel',
  /** Only the pending posts read by the model. */
  readPosts: 'read-airdrop-posts',
  /** Public facts about the cards' projects (A3): TVL, raises, hacks, token. */
  refreshFacts: 'refresh-airdrop-facts',
  /** The trading of the workspace wallets on the cards' venues (A5): fills, equity, PnL. */
  refreshVenues: 'refresh-airdrop-venues',
  /** The rewards waiting for the workspace wallets on Merkl (A6). */
  refreshRewards: 'refresh-airdrop-rewards',
  /** The workspace wallets' points in the programs public by address (A10). */
  refreshPoints: 'refresh-airdrop-points',
} as const;

/** One pending reading on request: a second paste while the first waits is read by the same job. */
export const AIRDROP_READ_JOB_ID = 'read-airdrop-posts-on-request';

/** One pending facts reading on request: the API asks for one when a card is saved. */
export const AIRDROP_FACTS_JOB_ID = 'refresh-airdrop-facts-on-request';

/** One pending venue reading on request: the API asks for one when a card with a venue is tracked (A5). */
export const AIRDROP_VENUES_JOB_ID = 'refresh-airdrop-venues-on-request';

/** One pending points reading on request: the API asks for one when a card read by address is tracked. */
export const AIRDROP_POINTS_JOB_ID = 'refresh-airdrop-points-on-request';

/** The news of the public channels (ADR 0066): their new posts, read by the language model. */
export const NEWS_QUEUE = 'news';

export const NEWS_JOB = { readNews: 'read-news' } as const;

/** One pending reading on request: the API asks for one when a channel is added or turned on again. */
export const NEWS_READ_JOB_ID = 'read-news-on-request';

export const previewChannelData = z.object({ channel: z.string().regex(/^\w{5,32}$/) });
export type PreviewChannelData = z.infer<typeof previewChannelData>;

/** `unreadable`: no such channel, a private one, or one that shows no page. */
export const previewChannelResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unreadable') }),
  z.object({
    status: z.literal('readable'),
    channel: z.string(),
    title: z.string(),
    /** The latest ones, newest first. */
    posts: z.array(z.object({ text: z.string(), url: z.string(), postedAt: z.string(), hasImage: z.boolean() })),
  }),
]);
export type PreviewChannelResult = z.infer<typeof previewChannelResult>;

/**
 * Transfers of managed wallets (Agents 2, ADR 0039): the API asks the worker, which holds the RPC
 * keys, to build and simulate a transfer and to broadcast it once the signer signed it; then the
 * worker follows it on-chain. Request/response over a dedicated queue, like the lookups.
 */
export const AGENTS_QUEUE = 'agents';

export const AGENTS_JOB = {
  prepareTransfer: 'prepare-transfer',
  broadcastTransfer: 'broadcast-transfer',
  trackTransfer: 'track-transfer',
  /** USDC to a venue or back, until it shows on the other side (ADR 0052); its data is `trackTransferData`. */
  trackArrival: 'track-arrival',
  /** Agents 3-5: an account action the signer signed, posted to the venue. */
  submitVenueAction: 'submit-venue-action',
  /** Agents 8-3, 9-4: what a wallet does with the program of a venue, built and simulated. */
  prepareVenueMove: 'prepare-venue-move',
  /** Agents 3-5: a managed wallet's account on a venue, read now. */
  readVenueAccount: 'read-venue-account',
  /** Agents 3-6b: a venue's markets and their marks, to price a manual order. */
  readVenueMarkets: 'read-venue-markets',
  /** Agents 3-10c: a market's candles, for the chart of the trade ticket. */
  readVenueCandles: 'read-venue-candles',
  /** Agents 3-8: the best route for a swap now, for the user to accept. */
  quoteSwap: 'quote-swap',
  /** Agents 3-8: the next transaction of a swap (its approval, or the swap), built and simulated. */
  prepareSwap: 'prepare-swap',
  /** What an address holds of a few coins, for a swap through an address of ours (ADR 0063). */
  readHoldings: 'read-holdings',
  /** The next transaction of such a swap, to be signed. */
  prepareOwnStep: 'prepare-own-step',
  /** Agents 3-8: where a sent transaction stands. */
  chainTransactionStatus: 'chain-transaction-status',
  /** Agents 3-10i: a swap of the workspace changed its balances: its wallets are read again now. */
  balancesChanged: 'balances-changed',
  /** Agents 9-6a: the money of a managed wallet on Arch, one step at a time (`archStepData`). */
  archStep: 'arch-step',
  /** A managed wallet in view: what it holds on chain now, and prices of a minute ago (ADR 0052). */
  lookAtWallet: 'look-at-wallet',
} as const;

const baseUnits = z.string().regex(/^\d{1,78}$/);
const refusedTransfer = z.object({
  status: z.literal('refused'),
  reason: z.enum(['unsupported', 'insufficient-funds', 'rejected']),
  message: z.string().max(300),
});

export const prepareTransferData = z.object({
  chain: z.string().min(3).max(100),
  asset: z.string().min(3).max(200),
  from: z.string().min(1).max(100),
  to: z.string().min(1).max(100),
  amount: z.union([baseUnits, z.literal('max')]),
});
export type PrepareTransferData = z.infer<typeof prepareTransferData>;

export const prepareTransferResult = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    amount: baseUnits,
    fee: baseUnits,
    maxFee: baseUnits,
    transaction: z.string().min(1).max(8192),
  }),
  refusedTransfer,
]);
export type PrepareTransferResult = z.infer<typeof prepareTransferResult>;

export const broadcastTransferData = z.object({
  chain: z.string().min(3).max(100),
  /** A swap's calldata can be tens of kilobytes (Agents 3-8). */
  signed: z.string().min(1).max(262_144),
});
export type BroadcastTransferData = z.infer<typeof broadcastTransferData>;

export const broadcastTransferResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('sent'), hash: z.string().min(1).max(200) }),
  refusedTransfer,
]);
export type BroadcastTransferResult = z.infer<typeof broadcastTransferResult>;

/** One round of following a sent operation; the worker schedules the next while it is pending. */
export const trackTransferData = z.object({
  tenantId: z.uuid(),
  operationId: z.uuid(),
  round: z.number().int().min(0).max(1000),
});
export type TrackTransferData = z.infer<typeof trackTransferData>;

/** Options of every round: an outage is retried a few times before the round is given up. */
export const TRACK_TRANSFER_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: true,
  removeOnFail: 100,
} as const;

export function trackTransferJobId(operationId: string, round: number): string {
  return `track-${operationId}-${String(round)}`;
}

/** The rounds of an arrival (ADR 0052), next to those that follow the same operation on chain. */
export function arrivalJobId(operationId: string, round: number): string {
  return `arrive-${operationId}-${String(round)}`;
}

/** A venue and its network (Agents 3-5): the API names both, the worker serves what it has. */
const venueTarget = z.object({
  venue: z.string().min(3).max(64),
  network: z.enum(['mainnet', 'testnet']),
});
/** A wallet's account on a venue: its EVM address in lowercase, its Solana one, or its key on Arch in hex. */
const venueAccount = z.string().regex(/^(?:0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44}|[0-9a-f]{64})$/);
/** `r`, `s`, `v` (Hyperliquid), or 64 bytes in base58 (Pacifica) or in hex (Arch). */
const venueSignature = z.union([
  z.object({
    r: z.string().regex(/^0x[0-9a-f]{64}$/),
    s: z.string().regex(/^0x[0-9a-f]{64}$/),
    v: z.number().int().min(27).max(28),
  }),
  z.string().regex(/^(?:[1-9A-HJ-NP-Za-km-z]{64,88}|[0-9a-f]{128})$/),
]);

/** As the signer returned it; the worker posts it unchanged. */
export const submitVenueActionData = venueTarget.extend({
  account: venueAccount,
  action: z.record(z.string(), z.unknown()),
  nonce: z.number().int().positive(),
  signature: venueSignature,
  expiresAfter: z.number().int().positive().nullable(),
});
export type SubmitVenueActionData = z.infer<typeof submitVenueActionData>;

/** `refused`: the venue said no (its reason, for the user); an outage fails the job instead. */
export const submitVenueActionResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('accepted') }),
  z.object({ status: z.literal('refused'), message: z.string().max(300) }),
]);
export type SubmitVenueActionResult = z.infer<typeof submitVenueActionResult>;

export const readVenueAccountData = venueTarget.extend({ account: venueAccount });
export type ReadVenueAccountData = z.infer<typeof readVenueAccountData>;

export const readVenueAccountResult = z.object({
  equity: exactDecimal,
  withdrawable: exactDecimal,
  marginUsed: exactDecimal,
  spotQuote: exactDecimal,
  positions: z.array(perpPositionResult),
  /** Null where the venue tells them only to the account itself. */
  tradingKeys: z
    .array(z.object({ name: z.string().max(200), address: venueAccount, validUntil: z.number().int().nullable() }))
    .nullable(),
});
export type ReadVenueAccountResult = z.infer<typeof readVenueAccountResult>;

/**
 * A call to the venue's program (Agents 8-3, 9-4): USDC in or out, or the key that may trade for the
 * account (null takes it away). Built and simulated like a transfer, and answered with
 * `prepareTransferResult`; its amount is zero when no USDC moves.
 */
export const prepareVenueMoveData = venueTarget.extend({
  account: venueAccount,
  move: z.discriminatedUnion('kind', [
    z.object({ kind: z.enum(['deposit', 'withdraw']), amount: baseUnits }),
    z.object({ kind: z.literal('trading-key'), address: venueAccount.nullable() }),
  ]),
});
export type PrepareVenueMoveData = z.infer<typeof prepareVenueMoveData>;

const archKey = z.string().regex(/^[0-9a-f]{64}$/);
const byteIndex = z.number().int().min(0).max(255);

/** As the signer returned it; the worker sends it unchanged. */
const archTransaction = z.object({
  version: z.literal(0),
  signatures: z
    .array(z.string().regex(/^[0-9a-f]{128}$/))
    .max(4)
    .readonly(),
  message: z.object({
    header: z.object({
      num_required_signatures: byteIndex,
      num_readonly_signed_accounts: byteIndex,
      num_readonly_unsigned_accounts: byteIndex,
    }),
    account_keys: z.array(archKey).max(64).readonly(),
    recent_blockhash: archKey,
    instructions: z
      .array(
        z.object({
          program_id_index: byteIndex,
          accounts: z.array(byteIndex).max(64).readonly(),
          data: z.string().regex(/^(?:[0-9a-f]{2}){0,1024}$/),
        }),
      )
      .max(4)
      .readonly(),
  }),
});

/** A step with Arch's exchange, chain or bridge (Agents 9-6a, ADR 0060), while the user waits. */
export const archStepData = z.discriminatedUnion('step', [
  z.object({ step: z.literal('read'), account: archKey }),
  z.object({ step: z.literal('challenge'), account: archKey }),
  z.object({
    step: z.literal('deposit-addresses'),
    token: z.string().min(1).max(4096),
    signature: z.string().regex(/^[0-9a-f]{128}$/),
  }),
  z.object({ step: z.literal('claim-gas'), account: archKey }),
  z.object({ step: z.literal('facts') }),
  z.object({ step: z.literal('trading-keys'), account: archKey }),
  z.object({ step: z.literal('send'), transaction: archTransaction, via: z.enum(['chain', 'exchange']) }),
]);
export type ArchStepData = z.infer<typeof archStepData>;

/** `refused`: Arch said no, with its reason; an outage fails the job instead. */
export const archStepResult = z.discriminatedUnion('step', [
  z.object({
    step: z.literal('read'),
    withdrawable: baseUnits,
    inWallet: baseUnits,
    gas: baseUnits,
    holdsAusd: z.boolean(),
    sequence: baseUnits,
    maker: z.object({ capital: exactDecimal, exposure: exactDecimal }),
    bridge: z.object({ deposits: z.boolean(), withdrawals: z.boolean() }),
  }),
  z.object({
    step: z.literal('challenge'),
    token: z.string(),
    nonce: archKey,
    issuedAt: z.number().int().positive(),
  }),
  z.object({
    step: z.literal('deposit-addresses'),
    eip155: z.string().regex(/^0x[0-9a-f]{40}$/),
    solana: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  }),
  z.object({ step: z.literal('claim-gas'), outcome: z.enum(['sent', 'already-given', 'refused']) }),
  z.object({ step: z.literal('facts'), blockhash: archKey, operator: archKey }),
  /** What the signer needs to write the approval of a new key. */
  z.object({
    step: z.literal('trading-keys'),
    nonce: z.number().int().nonnegative(),
    live: z.array(archKey).max(20),
  }),
  z.object({ step: z.literal('send'), outcome: z.enum(['done', 'sent']) }),
  z.object({ step: z.literal('refused'), message: z.string().max(300) }),
]);
export type ArchStepResult = z.infer<typeof archStepResult>;

export const readVenueMarketsData = venueTarget;
export type ReadVenueMarketsData = z.infer<typeof readVenueMarketsData>;

const positiveDecimal = z.string().regex(/^\d+(?:\.\d+)?$/);

/** A market as the venue trades it, with its mark now (null when the venue gives none). */
export const venueMarketResult = z.object({
  asset: z.string().min(3).max(200),
  symbol: z.string().min(1).max(64),
  venueRef: z.string().min(1).max(64),
  kind: z.enum(['perp', 'spot']),
  lot: positiveDecimal,
  price: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('tick'), tick: positiveDecimal }),
    z.object({
      kind: z.literal('significant'),
      figures: z.number().int().min(1).max(20),
      maxDecimals: z.number().int().min(0).max(20),
    }),
  ]),
  minNotional: positiveDecimal,
  /** Only told: the app's own limit is far lower. Imperial goes over 200 on some markets. */
  maxLeverage: z.number().int().min(1),
  /** Why no new position is opened there: open ones can only be closed. */
  closeOnly: z.string().min(1).max(200).optional(),
  mark: positiveDecimal.nullable(),
});
export type VenueMarketResult = z.infer<typeof venueMarketResult>;

export const readVenueMarketsResult = z.object({ markets: z.array(venueMarketResult) });
export type ReadVenueMarketsResult = z.infer<typeof readVenueMarketsResult>;

/** A market's candles between two times (milliseconds), at one width (Agents 3-10c). */
export const readVenueCandlesData = venueTarget.extend({
  market: z.string().min(3).max(200),
  interval: z.enum(['15m', '1h', '4h', '1d']),
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
});
export type ReadVenueCandlesData = z.infer<typeof readVenueCandlesData>;

export const readVenueCandlesResult = z.object({
  candles: z.array(
    z.object({
      start: z.number().int().nonnegative(),
      open: positiveDecimal,
      high: positiveDecimal,
      low: positiveDecimal,
      close: positiveDecimal,
    }),
  ),
});
export type ReadVenueCandlesResult = z.infer<typeof readVenueCandlesResult>;

/**
 * The engine (Agents 3-6, ADR 0042) hears of a wallet's new orders or cancels on this Valkey channel
 * right away; the database stays the truth, and the engine finds them on its own a few seconds later
 * without it.
 */
export const ENGINE_ORDERS_CHANNEL = 'engine:orders';
export const engineWakeSchema = z.object({ tenantId: z.uuid(), walletId: z.uuid() });
export type EngineWake = z.infer<typeof engineWakeSchema>;

/**
 * Swaps of managed wallets (Agents 3-8, ADR 0042): the API asks the worker for a quote, the engine
 * asks it for the next transaction of a swap (the token's approval, or the swap with a fresh route),
 * signs it at the signer, has the worker broadcast it and asks it where it stands.
 */
const swapRequest = z.object({
  chain: z.string().min(3).max(100),
  /** The managed wallet's address on the chain. */
  wallet: z.string().min(1).max(100),
  sell: z.string().min(3).max(200),
  buy: z.string().min(3).max(200),
  amount: baseUnits,
  slippageBps: z.number().int().min(1).max(1000),
});

export const quoteSwapData = swapRequest;
export type QuoteSwapData = z.infer<typeof quoteSwapData>;

const refusedSwap = z.object({
  status: z.literal('refused'),
  /** `price-moved`: no route gives the least the mandate accepts any more. */
  reason: z.enum(['unsupported', 'no-route', 'insufficient-funds', 'rejected', 'price-moved']),
  message: z.string().max(300),
});

export const quoteSwapResult = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('quoted'),
    provider: z.string().max(64),
    router: z.string().max(100),
    expectedBuy: baseUnits,
    minBuy: baseUnits,
    /** Network cost valued in the asset bought, when the provider estimates it. */
    networkFeeInBuy: baseUnits.nullable(),
    /** The router must be allowed to take the token first: one more transaction. */
    approval: z.boolean(),
  }),
  refusedSwap,
]);
export type QuoteSwapResult = z.infer<typeof quoteSwapResult>;

const swapAsset = z.string().min(3).max(200);

/** A search among the tokens a service swaps; on one network, or on all. */
export const findSwapTokensData = z.object({
  text: z.string().min(2).max(64),
  chain: z.string().max(100).nullable(),
});
export type FindSwapTokensData = z.infer<typeof findSwapTokensData>;

export const findSwapTokensResult = z.object({
  /** The service that delivers them. */
  provider: z.string(),
  tokens: z.array(
    z.object({
      asset: swapAsset,
      symbol: z.string(),
      decimals: z.number().int().nonnegative(),
      network: z.string(),
      logoUrl: z.string().nullable(),
      /** Whether the service vouches for it: anybody can make a token with the name of another. */
      verified: z.boolean(),
      fullName: z.string().nullable(),
    }),
  ),
});
export type FindSwapTokensResult = z.infer<typeof findSwapTokensResult>;

export const keepSwapTokenData = z.object({ asset: swapAsset });
export type KeepSwapTokenData = z.infer<typeof keepSwapTokenData>;

/** `unknown`: the service does not swap it now, or counts it with other decimals than ours. */
export const keepSwapTokenResult = z.object({ status: z.enum(['kept', 'unknown']) });
export type KeepSwapTokenResult = z.infer<typeof keepSwapTokenResult>;

/**
 * The price of a swap with a deposit address (ADR 0056): the worker asks the services with public addresses, and
 * nothing is opened.
 */
export const quoteDepositSwapData = z.object({
  sell: z.string().min(3).max(200),
  buy: z.string().min(3).max(200),
  amount: baseUnits,
  /** What would stay with us, whatever each service must be asked for. */
  keepBps: z.number().int().min(0).max(1000),
  /** The providers the operator turned off: never asked. */
  off: z.array(z.string().max(64)).max(100),
  /** Who would receive, once it is known: only our own routes look at it, for what paying them costs. */
  recipient: z.string().min(1).max(120).optional(),
});
export type QuoteDepositSwapData = z.infer<typeof quoteDepositSwapData>;

export const quoteDepositSwapResult = z.object({
  /** The best for the user first. */
  quotes: z.array(
    z.object({
      provider: z.string().max(64),
      expectedBuy: baseUnits,
      minBuy: baseUnits,
      seconds: z.number().nonnegative().nullable(),
      /** Whether a swap can be opened there, or only priced. */
      opens: z.boolean(),
      /** What opening the recipient's account of the coin took out of the amounts; null when nothing did. */
      accountCost: baseUnits.nullable().default(null),
      /** What comes back to the refund address, in base units of the coin sent and worth in those of `buy`. */
      comesBack: z.object({ amount: baseUnits, worth: baseUnits }).nullable().default(null),
    }),
  ),
  /**
   * The services without a usable quote; `unavailable` when they did not answer, `paused` when they are left out
   * for a while after failing several times in a row, `off` when the operator turned them off.
   */
  missing: z.array(
    z.object({
      provider: z.string().max(64),
      reason: z.enum([
        'unsupported',
        'too-small',
        'too-large',
        'no-route',
        'fee-too-high',
        'blocked',
        'rejected',
        'unavailable',
        'paused',
        'off',
      ]),
      /** The least the service takes of an amount too small, when it tells it: dollars, or units of the coin sent. */
      minimum: z.union([z.object({ usd: exactDecimal }), z.object({ units: baseUnits })]).optional(),
    }),
  ),
  /** Dollars of one coin on the market at the same moment; null when it was not read. */
  sellPrice: exactDecimal.nullable(),
  buyPrice: exactDecimal.nullable(),
});
export type QuoteDepositSwapResult = z.infer<typeof quoteDepositSwapResult>;

/** Opens it for real, with the addresses of the user. */
export const openDepositSwapData = z.object({
  provider: z.string().min(1).max(64),
  sell: z.string().min(3).max(200),
  buy: z.string().min(3).max(200),
  amount: baseUnits,
  /** What the user was shown: an offer that gives clearly less is refused. */
  expectedBuy: baseUnits,
  recipient: z.string().min(1).max(120),
  refundTo: z.string().min(1).max(120),
  /** What stays with us, in basis points, whatever the service must be asked for. */
  keepBps: z.number().int().min(0).max(1000),
  /** Where a service sends it; on an address of ours the signer does. Null: nowhere, so a service is asked for none. */
  feeTo: z.string().min(1).max(120).nullable(),
});
export type OpenDepositSwapData = z.infer<typeof openDepositSwapData>;

const refusedOpening = z.object({
  status: z.literal('refused'),
  /** `price-moved`: it now gives less than what the user was shown. */
  reason: z.enum([
    'unsupported',
    'too-small',
    'too-large',
    'no-route',
    'fee-too-high',
    'blocked',
    'rejected',
    'price-moved',
  ]),
});

export const openDepositSwapResult = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('opened'),
    depositAddress: z.string().min(1).max(120),
    reference: z.string().min(1).max(100),
    /** The service's whole answer, to settle a dispute with. */
    proof: z.string().min(2).max(200_000),
    /** What to send: at most what was asked, and less where the amount itself names the swap. */
    sellAmount: baseUnits,
    expectedBuy: baseUnits,
    minBuy: baseUnits,
    seconds: z.number().int().nonnegative().nullable(),
    /** ISO: until when the address may be shown. */
    depositBefore: z.iso.datetime(),
  }),
  refusedOpening,
]);
export type OpenDepositSwapResult = z.infer<typeof openDepositSwapResult>;

/** The same question for a route we sign: the address is the signer's to give, so only the terms come back. */
export const agreeOwnSwapResult = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('agreed'),
    expectedBuy: baseUnits,
    minBuy: baseUnits,
    seconds: z.number().int().nonnegative().nullable(),
    /** Of the coin sent, what would stay with us: the gas we put forward, and our fee. */
    gasKept: baseUnits,
    feeKept: baseUnits,
    /** The fee is worth a transaction of its own. */
    feeApart: z.boolean(),
  }),
  refusedOpening,
]);
export type AgreeOwnSwapResult = z.infer<typeof agreeOwnSwapResult>;

/** The wallet our fee was asked for, as the services write it. */
export const swapFeesHeldData = z.object({ account: z.string().regex(/^0x[0-9a-f]{40}$/u) });
export type SwapFeesHeldData = z.infer<typeof swapFeesHeldData>;
export const swapFeesHeldResult = z.object({
  services: z.array(
    z.object({
      id: z.string().min(1).max(64),
      /** Null when it did not answer. */
      held: z
        .array(z.object({ symbol: z.string(), decimals: z.number().int().min(0).max(36), units: baseUnits }))
        .nullable(),
    }),
  ),
});
export type SwapFeesHeldResult = z.infer<typeof swapFeesHeldResult>;

/** `minimum`: the least the swap must give, from its mandate. */
export const prepareSwapData = swapRequest.extend({ minimum: baseUnits });
export type PrepareSwapData = z.infer<typeof prepareSwapData>;

const unsignedCall = { transaction: z.string().min(1).max(200_000), fee: baseUnits, maxFee: baseUnits };

export const prepareSwapResult = z.discriminatedUnion('status', [
  /** The router must be allowed first: this approval (zero when an old allowance must go first). */
  z.object({
    status: z.literal('approve'),
    token: z.string().max(100),
    spender: z.string().max(100),
    amount: baseUnits,
    ...unsignedCall,
  }),
  z.object({
    status: z.literal('ready'),
    provider: z.string().max(64),
    router: z.string().max(100),
    expectedBuy: baseUnits,
    minBuy: baseUnits,
    ...unsignedCall,
  }),
  refusedSwap,
]);
export type PrepareSwapResult = z.infer<typeof prepareSwapResult>;

export const readHoldingsData = z.object({
  chain: z.string().min(3).max(100),
  address: z.string().min(1).max(100),
  /** Besides the network's own coin, which is always read. */
  assets: z.array(swapAsset).max(2),
});
export type ReadHoldingsData = z.infer<typeof readHoldingsData>;

export const readHoldingsResult = z.object({
  /** The network's own coin. */
  native: baseUnits,
  /** In the order they were asked. */
  held: z.array(baseUnits),
  /** Token accounts that are open and empty, each with a rent in it: on Solana only. */
  accounts: z.number().int().nonnegative().default(0),
});
export type ReadHoldingsResult = z.infer<typeof readHoldingsResult>;

/**
 * The next transaction of a swap through an address of ours (ADR 0063). `purpose` in the answer may differ from
 * what was asked: the address may need gas first, or the router its approval.
 */
export const prepareOwnStepData = z.object({
  step: z.enum(['fund', 'account', 'swap', 'deliver', 'fee', 'repay', 'refund', 'sweep']),
  chain: z.string().min(3).max(100),
  /** The deposit address, and the wallet that sends it gas. */
  address: z.string().min(1).max(100),
  gasWallet: z.string().min(1).max(100),
  sell: swapAsset,
  buy: swapAsset,
  /** Of what is swapped at most, delivered, kept or sent back; `max` for all there is. */
  amount: z.union([baseUnits, z.literal('max')]),
  /** What a swap leaves on the address for us, besides its gas. */
  keep: baseUnits,
  /** The least a swap must give. */
  minimum: baseUnits,
  /** Who receives: the recipient, the refund address, or us. */
  to: z.string().min(1).max(100),
});
export type PrepareOwnStepData = z.infer<typeof prepareOwnStepData>;

export const prepareOwnStepResult = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    purpose: z.enum(['fund', 'account', 'gas', 'approve', 'swap', 'deliver', 'fee', 'repay', 'refund', 'sweep']),
    /** The route of a swap. */
    provider: z.string().max(64).nullable(),
    amount: baseUnits,
    ...unsignedCall,
  }),
  z.object({
    status: z.literal('refused'),
    /** `no-gas`: the gas wallet has too little; `not-worth`: sending it costs more than it is worth. */
    reason: z.enum([...refusedSwap.shape.reason.options, 'no-gas', 'not-worth']),
    message: z.string().max(300),
  }),
]);
export type PrepareOwnStepResult = z.infer<typeof prepareOwnStepResult>;

export const chainTransactionStatusData = z.object({
  chain: z.string().min(3).max(100),
  hash: z.string().min(1).max(200),
  sentAt: z.iso.datetime(),
});
export type ChainTransactionStatusData = z.infer<typeof chainTransactionStatusData>;

export const chainTransactionStatusResult = z.object({
  status: z.enum(['pending', 'confirmed', 'failed', 'dropped']),
});
export type ChainTransactionStatusResult = z.infer<typeof chainTransactionStatusResult>;

export const balancesChangedData = z.object({ tenantId: z.uuid() });
export type BalancesChangedData = z.infer<typeof balancesChangedData>;

/**
 * The live look at a managed wallet while its page is open (ADR 0052): the networks are compared with
 * the stored balances, and those that differ are read and stored at once.
 */
export const lookAtWalletData = z.object({
  tenantId: z.uuid(),
  /** Its read wallets, one per address family. */
  walletIds: z.array(z.uuid()).min(1).max(8),
  /** Also a whole reading of every network, for tokens nobody on the platform has held yet. */
  full: z.boolean(),
});
export type LookAtWalletData = z.infer<typeof lookAtWalletData>;

export const lookAtWalletResult = z.object({
  /** One value for everything the wallets hold as stored: it changes when their balances do. */
  holdings: z.string().max(64),
  /** When its coins were last priced (milliseconds); null when they could not be. */
  pricedAt: z.number().int().nullable(),
  /** This look found different balances and stored them. */
  changed: z.boolean(),
  /** Networks that answered this time. */
  read: z.number().int().nonnegative(),
});
export type LookAtWalletResult = z.infer<typeof lookAtWalletResult>;
