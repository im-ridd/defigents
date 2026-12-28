import {
  addMarketMetrics,
  marketFiguresBetween,
  marketSumsBetween,
  positioningBetween,
  recordMarketMetrics,
  recordMarketSignals as saveMarketSignals,
  replaceSmartMoneyList,
  type Database,
  type SmartMoneyListRecord,
} from '@defigents/db';
import { DISCOVERY_QUEUE, FOLLOWED_EVM_QUEUE, SMART_MONEY_JOB, SMART_MONEY_QUEUE } from '@defigents/jobs';
import {
  describedCoins,
  FigureIndex,
  LIQUIDATION_METRICS,
  type CandleProvider,
  type LiquidationStream,
  type MarketMetric,
  type MarketMetricsProvider,
  type PerpAccountReader,
  type SmartTraderListProvider,
  type TraderLeaderboardProvider,
  type VaultListProvider,
} from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { PostgresFollowedEvmStore } from './followed-evm-store.ts';
import { heldFundingCoins } from './funding-trial-store.ts';
import { watchJobRuns } from './job-status.ts';
import {
  discoverFollowedChains,
  readFollowedBalances,
  readFollowedEvm,
  refreshSmartTraderLists,
  type FollowedEvmDependencies,
  type FollowedEvmServices,
  type SmartTraderListDependencies,
} from './jobs/followed-evm-jobs.ts';
import {
  readMarket,
  recordMarketSignals,
  type MarketDependencies,
  type RecordedSignal,
  type SignalDependencies,
} from './jobs/market-jobs.ts';
import type { PortfolioServices } from './jobs/portfolio-jobs.ts';
import {
  analyzeCandidates,
  readFollowedCurves,
  readFollowedFills,
  readFollowedPositions,
  readTopPositioning,
  refreshCandidates,
  type DiscoveryDependencies,
} from './jobs/smart-money-jobs.ts';
import { errorText, log } from './log.ts';
import { startLiquidations } from './liquidations.ts';
import { PostgresSmartMoneyStore } from './smart-money-store.ts';

/** Rhythm of the smart money jobs (ADR 0032). */
const POSITIONS_EVERY_MS = 60_000;
const FILLS_EVERY_MS = 2 * 60_000;
const CURVES_EVERY_MS = 3_600_000;
const CANDIDATES_EVERY_MS = 24 * 3_600_000;
/** A few candidates every 10 minutes: the 300 of the day spread over it, with room for retries. */
const ANALYSIS_EVERY_MS = 10 * 60_000;
const ANALYSIS_BATCH = 5;
/** The best candidates' positions: ~100 reads of weight 2 every 15 minutes (ADR 0033). */
const POSITIONING_EVERY_MS = 15 * 60_000;

/** The followed EVM wallets: chains checked every hour (each address once a day), moves, balances. */
const EVM_CHAINS_EVERY_MS = 3_600_000;
const EVM_MOVES_EVERY_MS = 15 * 60_000;
const EVM_BALANCES_EVERY_MS = 3_600_000;
const SMART_LISTS_EVERY_MS = 24 * 3_600_000;

/** Market context (ADR 0034): Hyperliquid with the positioning, the other sources every hour. */
const MARKET_FAST_EVERY_MS = 15 * 60_000;
const MARKET_HOURLY_EVERY_MS = 3_600_000;
/** Hyperliquid's coins are read every 15 minutes: the newest reading within this. */
const COINS_FRESH_MS = 3 * 3_600_000;

/** A recurring job: its queue, its rhythm and what it does (answering how many items it handled). */
export interface ScheduledJob {
  readonly queue: string;
  readonly every: number;
  readonly run: () => Promise<number>;
}

export interface SmartMoneyJobDependencies {
  readonly discovery: DiscoveryDependencies;
  readonly lists: SmartTraderListDependencies;
  /** Absent without an Alchemy key: the followed wallets are then read on Hyperliquid only. */
  readonly evm: FollowedEvmDependencies | undefined;
  /** The market context: Hyperliquid every 15 minutes, the other sources and the regime every hour. */
  readonly market?:
    | {
        readonly fast: MarketDependencies;
        readonly hourly: MarketDependencies;
        readonly signals: SignalDependencies;
      }
    | undefined;
}

/** Every smart money job this worker can run with the keys it has. */
export function smartMoneySchedules(deps: SmartMoneyJobDependencies): Map<string, ScheduledJob> {
  const { discovery, lists, evm, market } = deps;
  const jobs = new Map<string, ScheduledJob>([
    [
      SMART_MONEY_JOB.readPositions,
      { queue: SMART_MONEY_QUEUE, every: POSITIONS_EVERY_MS, run: () => readFollowedPositions(discovery) },
    ],
    [
      SMART_MONEY_JOB.readFills,
      { queue: SMART_MONEY_QUEUE, every: FILLS_EVERY_MS, run: () => readFollowedFills(discovery) },
    ],
    [
      SMART_MONEY_JOB.readCurves,
      { queue: SMART_MONEY_QUEUE, every: CURVES_EVERY_MS, run: () => readFollowedCurves(discovery) },
    ],
    [
      SMART_MONEY_JOB.refreshCandidates,
      { queue: DISCOVERY_QUEUE, every: CANDIDATES_EVERY_MS, run: () => refreshCandidates(discovery) },
    ],
    [
      SMART_MONEY_JOB.analyzeCandidates,
      { queue: DISCOVERY_QUEUE, every: ANALYSIS_EVERY_MS, run: () => analyzeCandidates(discovery, ANALYSIS_BATCH) },
    ],
    [
      SMART_MONEY_JOB.readPositioning,
      { queue: DISCOVERY_QUEUE, every: POSITIONING_EVERY_MS, run: () => readTopPositioning(discovery) },
    ],
  ]);
  if (lists.providers.length > 0) {
    jobs.set(SMART_MONEY_JOB.refreshSmartLists, {
      queue: DISCOVERY_QUEUE,
      every: SMART_LISTS_EVERY_MS,
      run: () => refreshSmartTraderLists(lists),
    });
  }
  if (market) {
    jobs.set(SMART_MONEY_JOB.readMarketFast, {
      queue: DISCOVERY_QUEUE,
      every: MARKET_FAST_EVERY_MS,
      run: () => readMarket(market.fast),
    });
    jobs.set(SMART_MONEY_JOB.readMarketHourly, {
      queue: DISCOVERY_QUEUE,
      every: MARKET_HOURLY_EVERY_MS,
      run: () => readMarket(market.hourly),
    });
    jobs.set(SMART_MONEY_JOB.recordMarketSignals, {
      queue: DISCOVERY_QUEUE,
      every: MARKET_HOURLY_EVERY_MS,
      run: () => recordMarketSignals(market.signals),
    });
  }
  if (evm) {
    jobs.set(SMART_MONEY_JOB.discoverEvmChains, {
      queue: FOLLOWED_EVM_QUEUE,
      every: EVM_CHAINS_EVERY_MS,
      run: () => discoverFollowedChains(evm),
    });
    jobs.set(SMART_MONEY_JOB.readEvmMoves, {
      queue: FOLLOWED_EVM_QUEUE,
      every: EVM_MOVES_EVERY_MS,
      run: () => readFollowedEvm(evm),
    });
    jobs.set(SMART_MONEY_JOB.readEvmBalances, {
      queue: FOLLOWED_EVM_QUEUE,
      every: EVM_BALANCES_EVERY_MS,
      run: () => readFollowedBalances(evm),
    });
  }
  return jobs;
}

const KNOWN_JOBS: ReadonlySet<string> = new Set(Object.values(SMART_MONEY_JOB));

/**
 * BullMQ processor of the smart money queues. A job this worker cannot run (a key missing, asked
 * by the API when a wallet is followed) is skipped; an unknown one fails.
 */
export function createSmartMoneyProcessor(
  jobs: ReadonlyMap<string, ScheduledJob>,
): (job: Pick<Job, 'name'>) => Promise<number> {
  return (job) => {
    const scheduled = jobs.get(job.name);
    if (scheduled) return scheduled.run();
    if (KNOWN_JOBS.has(job.name)) return Promise.resolve(0);
    return Promise.reject(new Error(`unknown smart money job: ${job.name}`));
  };
}

export interface SmartMoneyOptions {
  readonly redis: Redis;
  readonly db: Database;
  readonly reader: PerpAccountReader;
  readonly leaderboard: TraderLeaderboardProvider;
  readonly vaults: VaultListProvider;
  readonly smartTraderLists: readonly SmartTraderListProvider[];
  readonly followedEvm: FollowedEvmServices | undefined;
  readonly prices: PortfolioServices['prices'];
  readonly market: {
    readonly fast: readonly MarketMetricsProvider[];
    readonly hourly: readonly MarketMetricsProvider[];
    readonly candles: CandleProvider;
    readonly liquidations: readonly LiquidationStream[];
  };
  readonly clock: Clock;
}

const QUEUES = [SMART_MONEY_QUEUE, DISCOVERY_QUEUE, FOLLOWED_EVM_QUEUE];

/**
 * The smart money queues with their schedules and workers, one job at a time each: the venue's
 * weight budget is shared in this process. A job this worker cannot run (a key missing) has its
 * schedule removed. Returns what closes them.
 */
export async function startSmartMoney(options: SmartMoneyOptions): Promise<() => Promise<void>> {
  const { redis, db, clock } = options;
  const discovery = {
    store: new PostgresSmartMoneyStore(db),
    reader: options.reader,
    leaderboard: options.leaderboard,
    vaults: options.vaults,
    clock,
  };
  const lists = {
    providers: options.smartTraderLists,
    save: (source: string, traders: readonly SmartMoneyListRecord[]) => replaceSmartMoneyList(db, source, traders),
  };
  const evm = options.followedEvm && {
    store: new PostgresFollowedEvmStore(db),
    services: options.followedEvm,
    prices: options.prices,
    clock,
  };
  const save = (metrics: readonly MarketMetric[]): Promise<number> => recordMarketMetrics(db, metrics);
  // The coins of Hyperliquid's newest reading (every 15 minutes).
  const describedNow = async (): Promise<string[]> => {
    const now = clock.now();
    return describedCoins(
      new FigureIndex(await marketFiguresBetween(db, new Date(now - COINS_FRESH_MS), new Date(now))),
    );
  };
  const market = {
    fast: { providers: options.market.fast, save, clock },
    hourly: {
      providers: options.market.hourly,
      candles: options.market.candles,
      save,
      coins: async () => [...new Set([...(await describedNow()), ...(await heldFundingCoins(db))])],
      clock,
    },
    signals: {
      figures: (since: Date, at: Date) => marketFiguresBetween(db, since, at),
      positioning: (since: Date, at: Date) => positioningBetween(db, since, at),
      liquidations: (since: Date, at: Date) => marketSumsBetween(db, LIQUIDATION_METRICS, since, at),
      save: (signals: readonly RecordedSignal[]) => saveMarketSignals(db, signals),
      clock,
    },
  };
  const jobs = smartMoneySchedules({ discovery, lists, evm, market });
  const stopLiquidations = await startLiquidations({
    streams: options.market.liquidations,
    coins: describedNow,
    add: (figures) => addMarketMetrics(db, figures),
    clock,
  });
  const queues = new Map(QUEUES.map((name) => [name, new Queue(name, { connection: redis })]));
  for (const job of Object.values(SMART_MONEY_JOB)) {
    const scheduled = jobs.get(job);
    for (const [name, queue] of queues) {
      if (scheduled?.queue === name) {
        await queue.upsertJobScheduler(
          job,
          { every: scheduled.every },
          { name: job, opts: { removeOnComplete: true, removeOnFail: 50 } },
        );
      } else {
        await queue.removeJobScheduler(job);
      }
    }
  }
  const processor = createSmartMoneyProcessor(jobs);
  const workers = [...queues.keys()].map((name) => {
    const worker = new Worker(name, processor, { connection: redis, concurrency: 1 });
    watchJobRuns(worker, name, db);
    worker.on('failed', (job, error) => {
      log.warn('smart money job failed', { job: job?.name, error: errorText(error) });
    });
    worker.on('error', (error) => {
      log.error('smart money worker error', { error: errorText(error) });
    });
    return worker;
  });
  return async () => {
    await stopLiquidations();
    for (const worker of workers) await worker.close();
    for (const queue of queues.values()) await queue.close();
  };
}
