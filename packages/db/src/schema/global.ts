import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * GLOBAL tables (ADR 0004): reference data shared by every tenant, no `tenant_id`, no RLS.
 * The application role can only read them. `assets` and `prices` are written by the worker through
 * narrow SECURITY DEFINER functions owned by `defigents_refdata` (ADR 0008).
 */
export const chains = pgTable('chains', {
  /** CAIP-2 chain id, e.g. `eip155:42161`. */
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Chain family: evm, solana, graphene... */
  family: text('family').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Descriptive data of assets (CAIP-19), merged from several providers. */
export const assets = pgTable(
  'assets',
  {
    /** CAIP-19 asset id, e.g. `eip155:42161/erc20:0xaf88…5831`. */
    id: text('id').primaryKey(),
    chainId: text('chain_id')
      .notNull()
      .references(() => chains.id),
    symbol: text('symbol'),
    name: text('name'),
    decimals: integer('decimals'),
    logoUrl: text('logo_url'),
    /** NULL = no provider has an opinion yet. */
    spam: boolean('spam'),
    /** Provider of the latest update (provenance, ADR 0002). */
    source: text('source').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('assets_chain_idx').on(t.chainId)],
);

/**
 * USD price history: a GLOBAL TimescaleDB hypertable on `ts` (security migration). Read-only for
 * the application role; no tenant data, so no guarded view is needed.
 */
export const prices = pgTable(
  'prices',
  {
    assetId: text('asset_id').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    /** Exact decimal of any scale (ADR 0003): memecoins can cost 1e-12 USD. */
    usd: numeric('usd').notNull(),
    source: text('source').notNull(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.ts] })],
);

/**
 * Price candles of the coin charts (ADR 0021): hourly and daily, from an exchange or a price feed.
 * GLOBAL hypertable, written only by `app.upsert_price_candles`; the last candle is still open and
 * is replaced until it closes.
 */
export const priceCandles = pgTable(
  'price_candles',
  {
    assetId: text('asset_id').notNull(),
    /** `1h` or `1d`. */
    interval: text('interval').notNull(),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    open: numeric('open').notNull(),
    high: numeric('high').notNull(),
    low: numeric('low').notNull(),
    close: numeric('close').notNull(),
    source: text('source').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.interval, t.startAt] })],
);

/**
 * The newest price of each asset, kept by `app.record_prices` with every write: a primary-key
 * lookup instead of a search through every chunk of the `prices` hypertable.
 */
export const latestPrices = pgTable('latest_prices', {
  assetId: text('asset_id').primaryKey(),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  usd: numeric('usd').notNull(),
  source: text('source').notNull(),
});

/**
 * Yields of DeFi pools (Fase 3, block 3d), the latest reading of a provider: global reference
 * data, replaced as a whole by `app.replace_yield_pools`. Percentages per year.
 */
export const yieldPools = pgTable('yield_pools', {
  poolId: text('pool_id').primaryKey(),
  chainId: text('chain_id').notNull(),
  project: text('project').notNull(),
  symbol: text('symbol').notNull(),
  underlying: text('underlying').array().notNull(),
  /** Symbol and USD price of each underlying token, same order; null elements when unknown (ADR 0020). */
  underlyingSymbols: text('underlying_symbols')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  underlyingPrices: numeric('underlying_prices')
    .array()
    .notNull()
    .default(sql`'{}'::numeric[]`),
  tvlUsd: numeric('tvl_usd').notNull(),
  apy: numeric('apy'),
  apyBase: numeric('apy_base'),
  apyReward: numeric('apy_reward'),
  /** Yearly cost of borrowing the pool's token, net of rewards to borrowers; null when unknown. */
  apyBorrow: numeric('apy_borrow'),
  stablecoin: boolean('stablecoin').notNull(),
  ilRisk: boolean('il_risk').notNull(),
  /** The provider's note on the pool (`Expert Mode`…), ADR 0020. */
  poolMeta: text('pool_meta'),
  /** Average rate of the last 30 days, days of rates known, the provider's outlier flag (block 3e-3). */
  apyMean30d: numeric('apy_mean_30d'),
  apyDays: integer('apy_days'),
  outlier: boolean('outlier').notNull().default(false),
  /** Symbols of the tokens the rewards are paid in. */
  rewardSymbols: text('reward_symbols')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** Page of the pool on the provider's site. */
  url: text('url'),
  source: text('source').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The deposit page of a yield pool on the protocol's own app (ADR 0036), asked pool by pool:
 * kept apart from `yield_pools`, which is replaced as a whole every hour. A null `url` means the
 * pool was checked and has no page; `checked_at` tells when to ask again.
 */
export const poolLinks = pgTable('pool_links', {
  poolId: text('pool_id').primaryKey(),
  url: text('url'),
  source: text('source').notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Facts about DeFi protocols (ADR 0020, block 3e-2): size, age, audits, latest hack. Global
 * reference data, replaced as a whole by `app.replace_protocols`; the risk tier is computed when
 * read (`assessProtocol` in core).
 */
export const protocols = pgTable('protocols', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  category: text('category'),
  tvlUsd: numeric('tvl_usd'),
  /** Percent over 7 days. */
  tvlChange7d: numeric('tvl_change_7d'),
  listedAt: timestamp('listed_at', { withTimezone: true }),
  audits: integer('audits'),
  url: text('url'),
  lastHackAt: timestamp('last_hack_at', { withTimezone: true }),
  lastHackLostUsd: numeric('last_hack_lost_usd'),
  source: text('source').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Incentive campaigns (block 3h): rewards in tokens for a limited time, from Merkl. Global reference
 * data replaced as a whole by `app.replace_incentive_campaigns`.
 */
export const incentiveCampaigns = pgTable('incentive_campaigns', {
  id: text('id').primaryKey(),
  chainId: text('chain_id').notNull(),
  name: text('name').notNull(),
  action: text('action').notNull(),
  protocol: text('protocol'),
  protocolName: text('protocol_name'),
  protocolUrl: text('protocol_url'),
  depositSymbols: text('deposit_symbols').array().notNull(),
  depositPrices: numeric('deposit_prices').array().notNull(),
  tvlUsd: numeric('tvl_usd').notNull(),
  apr: numeric('apr').notNull(),
  nativeApr: numeric('native_apr'),
  rewardSymbols: text('reward_symbols').array().notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  url: text('url'),
  source: text('source').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * How each kind of background job went the last time (admin page, ADR 0031): one row per job name,
 * kept by the worker through `app.record_job_run`. Global and technical: no tenant data.
 */
export const jobStatus = pgTable('job_status', {
  job: text('job').primaryKey(),
  /** Queue it runs on. */
  queue: text('queue').notNull(),
  lastStartedAt: timestamp('last_started_at', { withTimezone: true }).notNull(),
  lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }).notNull(),
  lastOk: boolean('last_ok').notNull(),
  /** What the job reports it did (assets priced, candles written...), when it reports a number. */
  lastResult: bigint('last_result', { mode: 'number' }),
  lastError: text('last_error'),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
  runs: bigint('runs', { mode: 'number' }).notNull().default(0),
  failures: bigint('failures', { mode: 'number' }).notNull().default(0),
});

/**
 * Market context (ADR 0034, SM-2c): public market figures (funding, open interest, the crowd's
 * side, fear and greed, implied volatility, stablecoins, the Fed's odds, the regime), one row per
 * venue, metric, subject and hour, at the hour each figure was measured. GLOBAL hypertable, written
 * only by `app.record_market_metrics`; the last reading of an hour wins.
 */
export const marketMetrics = pgTable(
  'market_metrics',
  {
    metric: text('metric').notNull(),
    /** A coin (`BTC`), `market`, or for the Fed `meeting date|outcome`. */
    subject: text('subject').notNull(),
    venue: text('venue').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    value: numeric('value').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.metric, t.subject, t.venue, t.ts] })],
);

/**
 * The history of the strategies' markets (Agents 4-4, ADR 0044): closed candles with their volume,
 * per market, interval and source. `market` is the Hyperliquid perp (CAIP); `source` says whose
 * candles they are: the venue's own, or the same coin's perp on Binance for the years before.
 * GLOBAL hypertable, written only by `app.record_market_candles`.
 */
export const marketCandles = pgTable(
  'market_candles',
  {
    market: text('market').notNull(),
    /** `15m`, `1h`, `4h` or `1d`. */
    interval: text('interval').notNull(),
    /** `hyperliquid` or `binance`. */
    source: text('source').notNull(),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    open: numeric('open').notNull(),
    high: numeric('high').notNull(),
    low: numeric('low').notNull(),
    close: numeric('close').notNull(),
    /** Quantity traded, in the market's base coin. */
    volume: numeric('volume').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.market, t.interval, t.source, t.startAt] })],
);

/**
 * Backtests of the strategies (Agents 4-5, ADR 0044): one row per run, written when it starts and
 * again when it ends, with the whole report (calibration and verification, figures per phase,
 * curves, trades). GLOBAL table: the app role only reads it, the worker writes it through
 * `app.record_strategy_run`, owned by `defigents_strategist`.
 */
export const strategyRuns = pgTable(
  'strategy_runs',
  {
    id: uuid('id').primaryKey(),
    /** The strategy's id and version in the catalog. */
    strategy: text('strategy').notNull(),
    version: integer('version').notNull(),
    /** The Hyperliquid perp (CAIP) and the strategy's timeframe. */
    market: text('market').notNull(),
    timeframe: text('timeframe').notNull(),
    /** The bot's parameters and the cost model the run used. */
    params: jsonb('params').notNull(),
    costs: jsonb('costs').notNull(),
    periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
    verifyFrom: timestamp('verify_from', { withTimezone: true }).notNull(),
    periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
    /** `running`, `done` or `failed`. */
    status: text('status').notNull(),
    /** Who started it: the operator page, or the command line. */
    origin: text('origin').notNull(),
    error: text('error'),
    report: jsonb('report'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('strategy_runs_created_idx').on(t.createdAt)],
);

/**
 * The versions of the strategies and where each stands (Agents 4-8, ADR 0044). The definitions live
 * in the repository: here is a copy, kept up to date until the version goes to paper and frozen from
 * then on, so a later change of the file shows. GLOBAL table, written only by the functions of
 * `defigents_strategist`; only the platform's own account changes a stage.
 */
export const strategyVersions = pgTable(
  'strategy_versions',
  {
    strategy: text('strategy').notNull(),
    version: integer('version').notNull(),
    /** `draft`, `backtest`, `paper`, `live`, `published` or `retired`. */
    stage: text('stage').notNull().default('draft'),
    stageSince: timestamp('stage_since', { withTimezone: true }).notNull().defaultNow(),
    /** The definition with the parameters it exposes; null until the API first registers it. */
    definition: jsonb('definition'),
    /** When the definition last changed (backtests before it are of another one); null = never. */
    definitionAt: timestamp('definition_at', { withTimezone: true }),
    /** Backtests, paper and live results of the operator, as last saved for the catalog. */
    results: jsonb('results'),
    resultsAt: timestamp('results_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.strategy, t.version] })],
);

/**
 * Funding trials (Agents 5, ADR 0045): pairs of opposite positions on two venues, simulated by the
 * worker for the platform's own account. GLOBAL tables without funds nor wallets, written only by the
 * functions of `defigents_strategist`.
 */
export const fundingTrials = pgTable('funding_trials', {
  id: uuid('id').primaryKey(),
  /** Objective, capital and venues, as `parseFundingTrialConfig` checked them. */
  config: jsonb('config').notNull(),
  /** `running`, `stopping` (the worker closes its positions) or `stopped`. */
  status: text('status').notNull().default('running'),
  /** The simulated accounts and positions; null until the first step. */
  state: jsonb('state'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** When the worker last stepped it. */
  steppedAt: timestamp('stepped_at', { withTimezone: true }),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }),
});

/** A trial's money hour by hour, its positions at the venues' prices. */
export const fundingTrialEquity = pgTable(
  'funding_trial_equity',
  {
    trialId: uuid('trial_id')
      .notNull()
      .references(() => fundingTrials.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull(),
    equity: numeric('equity').notNull(),
  },
  (t) => [primaryKey({ columns: [t.trialId, t.at] })],
);

/** What a trial did and why. Only added. */
export const fundingTrialEvents = pgTable(
  'funding_trial_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    trialId: uuid('trial_id')
      .notNull()
      .references(() => fundingTrials.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull(),
    kind: text('kind').notNull(),
    message: text('message').notNull(),
    details: jsonb('details').notNull().default({}),
  },
  (t) => [index('funding_trial_events_idx').on(t.trialId, t.at)],
);

/**
 * Limit orders simulated on both legs of a pair (Agents 5-2, ADR 0045): as they were posted on the
 * real books and, once the venues' trades are read, what would have become of them. GLOBAL table,
 * written only through the functions of `defigents_strategist`.
 */
export const fundingLimitProbes = pgTable(
  'funding_limit_probes',
  {
    id: uuid('id').primaryKey(),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull(),
    posted: jsonb('posted').notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    /** Null while it waits, and when the trades could not be read any more. */
    outcome: jsonb('outcome'),
  },
  (t) => [index('funding_limit_probes_idx').on(t.postedAt)],
);

/**
 * The comparison of the swap services (docs/piani/fase-swap.md, ADR 0056): for a week, every hour, what
 * each service would deliver for the same swaps, with the market prices of that moment. Quotes only, no
 * order. GLOBAL table, written only by `app.record_swap_quotes`; it goes away when the services are chosen.
 */
export const swapQuoteSamples = pgTable(
  'swap_quote_samples',
  {
    /** The hour the round belongs to. */
    roundAt: timestamp('round_at', { withTimezone: true }).notNull(),
    provider: text('provider').notNull(),
    sellAsset: text('sell_asset').notNull(),
    buyAsset: text('buy_asset').notNull(),
    /** The size of the swap in dollars. */
    usd: integer('usd').notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull(),
    /** Base units. */
    sellAmount: numeric('sell_amount').notNull(),
    /** Market prices in dollars, read just before asking. */
    sellPrice: numeric('sell_price').notNull(),
    buyPrice: numeric('buy_price').notNull(),
    /** Our fee, already inside what arrives; zero for the services that cannot take one. */
    appFeeBps: integer('app_fee_bps').notNull(),
    /** Base units that would arrive; null when there is no quote. */
    expectedBuy: numeric('expected_buy'),
    minBuy: numeric('min_buy'),
    seconds: integer('seconds'),
    /** Why there is no quote: a refusal of the service, or `unavailable` when it did not answer. */
    missing: text('missing'),
    detail: text('detail'),
  },
  (t) => [
    primaryKey({
      name: 'swap_quote_samples_pk',
      columns: [t.roundAt, t.provider, t.sellAsset, t.buyAsset, t.usd],
    }),
  ],
);

/**
 * Market signals (SM-2d): each rule that fired, once per coin and day, with the coin's price at the
 * first hour it fired; how it went afterwards is read from the price series. GLOBAL table, written
 * only by `app.record_market_signals`.
 */
export const marketSignals = pgTable(
  'market_signals',
  {
    kind: text('kind').notNull(),
    subject: text('subject').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull(),
    /** `up` or `down`: the move the rule expects. */
    direction: text('direction').notNull(),
    price: numeric('price').notNull(),
    /** The figures that triggered it, as exact decimal strings. */
    facts: jsonb('facts').$type<Record<string, string>>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.subject, t.day] }), index('market_signals_day_idx').on(t.day)],
);
