import { createDatabase, raiseOperatorAlert } from '@defigents/db';
import {
  AGENTS_QUEUE,
  AIRDROP_JOB,
  AIRDROP_QUEUE,
  AIRDROP_FACTS_JOB_ID,
  AIRDROP_POINTS_JOB_ID,
  AIRDROP_VENUES_JOB_ID,
  AIRDROP_READ_JOB_ID,
  DISCOVERY_QUEUE,
  FOLLOWED_EVM_QUEUE,
  HISTORY_QUEUE,
  LOOKUP_QUEUE,
  NEWS_JOB,
  NEWS_QUEUE,
  NEWS_READ_JOB_ID,
  PORTFOLIO_QUEUE,
  SMART_MONEY_QUEUE,
  WORKER_STATUS_KEY,
} from '@defigents/jobs';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { HttpSigner } from './agents/signer-client.ts';
import { SignerWatch, startSignerWatch } from './agents/signer-watch.ts';
import { BACKUP_WATCH_MS, BackupWatch, DiskBackupFolder } from './operator/backup-service.ts';
import { startPeriodic } from './periodic.ts';
import { QueueTransferNetwork } from './agents/transfer-network.ts';
import { QueueWalletLooker } from './agents/live-wallets.ts';
import { QueueDepositSwapAsker } from './deposit-swaps/deposit-swap-quoter.ts';
import { QueueOwnSwapGasReader } from './deposit-swaps/own-swap-gas.ts';
import { QueueSwapQuoter } from './agents/swap-quoter.ts';
import { QueueArchGateway } from './agents/arch-gateway.ts';
import { QueueVenueGateway } from './agents/venue-gateway.ts';
import { buildApp } from './app.ts';
import { MemoryFlowStore, type FlowStore } from './auth/flows.ts';
import { ValkeyFlowStore } from './auth/valkey-flow-store.ts';
import { loadConfig } from './config.ts';
import { QueueBackground } from './operator/background.ts';
import { QueueBacktestLauncher } from './operator/backtest-service.ts';
import { BASKET_STEP, ICHIMOKU_STEP, QueueFundingStepper } from './operator/funding-trial-service.ts';
import { QueueChannelChecker } from './news/channel-checker.ts';
import { QueueSnapshotTrigger } from './portfolio/snapshot-trigger.ts';
import { QueueWalletLookups } from './portfolio/wallet-lookups.ts';
import { kickoffFollowed } from './smart-money/follow-kickoff.ts';
import { redactUrls } from './redact.ts';

/** The queues the API produces to or reads (ADR 0008, 0016, 0031); none without Valkey (development). */
function openQueues(redis: Redis) {
  // Producer side of the worker's queue: new wallets are snapshotted right away.
  const queue = new Queue(PORTFOLIO_QUEUE, { connection: redis });
  // Lookups answered by the worker (ADR 0016); QueueEvents blocks, so it gets its own connection.
  const lookupQueue = new Queue(LOOKUP_QUEUE, { connection: redis });
  const lookupEvents = new QueueEvents(LOOKUP_QUEUE, { connection: redis.duplicate({ maxRetriesPerRequest: null }) });
  // The admin page reads the queues' counts and schedules, and the worker's report (ADR 0031).
  const historyQueue = new Queue(HISTORY_QUEUE, { connection: redis });
  // The smart money queues: read by the admin page, and a followed address is read at once.
  const smartMoneyQueues = new Map(
    [SMART_MONEY_QUEUE, DISCOVERY_QUEUE, FOLLOWED_EVM_QUEUE].map((name) => [
      name,
      new Queue(name, { connection: redis }),
    ]),
  );
  // The airdrop inbox (A2): a pasted post is read at once.
  const airdropQueue = new Queue(AIRDROP_QUEUE, { connection: redis });
  const background = new QueueBackground(
    [queue, historyQueue, lookupQueue, ...smartMoneyQueues.values(), airdropQueue],
    () => redis.get(WORKER_STATUS_KEY),
  );
  // Backtests asked from the operator page run on the worker's history queue (Agents 4-5).
  const backtestLauncher = new QueueBacktestLauncher(historyQueue);
  const fundingStepper = new QueueFundingStepper(historyQueue);
  const basketStepper = new QueueFundingStepper(historyQueue, BASKET_STEP);
  const ichimokuStepper = new QueueFundingStepper(historyQueue, ICHIMOKU_STEP);
  const followKickoff = (): Promise<void> => kickoffFollowed(smartMoneyQueues);
  const airdropReadKickoff = async (): Promise<void> => {
    await airdropQueue.add(
      AIRDROP_JOB.readPosts,
      {},
      { jobId: AIRDROP_READ_JOB_ID, removeOnComplete: true, removeOnFail: true },
    );
  };
  // A channel added to the news, or turned on again, is read at once (ADR 0066).
  const newsQueue = new Queue(NEWS_QUEUE, { connection: redis });
  const newsReadKickoff = async (): Promise<void> => {
    await newsQueue.add(NEWS_JOB.readNews, {}, { jobId: NEWS_READ_JOB_ID, removeOnComplete: true, removeOnFail: true });
  };
  const channelChecker = new QueueChannelChecker(lookupQueue, lookupEvents);
  // A saved card has its facts read at once (A3).
  const airdropFactsKickoff = async (): Promise<void> => {
    await airdropQueue.add(
      AIRDROP_JOB.refreshFacts,
      {},
      { jobId: AIRDROP_FACTS_JOB_ID, removeOnComplete: true, removeOnFail: true },
    );
  };
  // A card with a venue, once tracked, has its wallets' trading read at once (A5).
  const airdropVenuesKickoff = async (): Promise<void> => {
    await airdropQueue.add(
      AIRDROP_JOB.refreshVenues,
      {},
      { jobId: AIRDROP_VENUES_JOB_ID, removeOnComplete: true, removeOnFail: true },
    );
  };
  // A card whose points are read by address, once tracked, has them read at once (A10).
  const airdropPointsKickoff = async (): Promise<void> => {
    await airdropQueue.add(
      AIRDROP_JOB.refreshPoints,
      {},
      { jobId: AIRDROP_POINTS_JOB_ID, removeOnComplete: true, removeOnFail: true },
    );
  };
  // Transfers of managed wallets (Agents 2) and their accounts on venues (Agents 3-5): the worker
  // builds, reads and sends while the user waits.
  const agentsQueue = new Queue(AGENTS_QUEUE, { connection: redis });
  const agentsEvents = new QueueEvents(AGENTS_QUEUE, { connection: redis.duplicate({ maxRetriesPerRequest: null }) });
  const transferNetwork = new QueueTransferNetwork(agentsQueue, agentsEvents);
  const venueGateway = new QueueVenueGateway(agentsQueue, agentsEvents);
  const archGateway = new QueueArchGateway(agentsQueue, agentsEvents);
  const swapQuoter = new QueueSwapQuoter(agentsQueue, agentsEvents);
  const depositSwapAsker = new QueueDepositSwapAsker(lookupQueue, lookupEvents);
  const ownSwapGas = new QueueOwnSwapGasReader(agentsQueue, agentsEvents);
  const walletLooker = new QueueWalletLooker(agentsQueue, agentsEvents);
  const close = async (): Promise<void> => {
    await agentsEvents.close();
    await agentsQueue.close();
    await queue.close();
    await historyQueue.close();
    for (const smartMoney of smartMoneyQueues.values()) await smartMoney.close();
    await airdropQueue.close();
    await newsQueue.close();
    await lookupEvents.close();
    await lookupQueue.close();
  };
  return {
    queue,
    lookupQueue,
    lookupEvents,
    background,
    backtestLauncher,
    fundingStepper,
    basketStepper,
    ichimokuStepper,
    followKickoff,
    airdropReadKickoff,
    newsReadKickoff,
    channelChecker,
    airdropFactsKickoff,
    airdropVenuesKickoff,
    airdropPointsKickoff,
    transferNetwork,
    venueGateway,
    archGateway,
    swapQuoter,
    depositSwapAsker,
    ownSwapGas,
    walletLooker,
    close,
  };
}

/** Composition root: reads the environment, wires the adapters and starts listening. */
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const database = createDatabase({
    connectionString: config.databaseUrl,
    maxConnections: 5,
    applicationName: 'defigents-api',
  });
  const redis = config.valkeyUrl ? new Redis(config.valkeyUrl, { lazyConnect: true }) : undefined;
  if (redis) await redis.connect();
  const flows: FlowStore = redis ? new ValkeyFlowStore(redis) : new MemoryFlowStore();

  const queues = redis ? openQueues(redis) : undefined;
  // The app's logger exists only once the app is built: lookups that fail before that are not logged.
  const logger: { warn?: (error: unknown) => void } = {};
  const signer = config.signer ? new HttpSigner(config.signer) : undefined;
  const app = await buildApp({
    config,
    db: database.db,
    flows,
    ...(redis ? { redis } : {}),
    ...(signer ? { signer, depositSwapSigner: signer } : {}),
    ...(queues
      ? {
          background: queues.background,
          backtestLauncher: queues.backtestLauncher,
          fundingStepper: queues.fundingStepper,
          basketStepper: queues.basketStepper,
          ichimokuStepper: queues.ichimokuStepper,
          followKickoff: queues.followKickoff,
          airdropReadKickoff: queues.airdropReadKickoff,
          newsReadKickoff: queues.newsReadKickoff,
          channelChecker: queues.channelChecker,
          airdropFactsKickoff: queues.airdropFactsKickoff,
          airdropVenuesKickoff: queues.airdropVenuesKickoff,
          airdropPointsKickoff: queues.airdropPointsKickoff,
          transferNetwork: queues.transferNetwork,
          venueGateway: queues.venueGateway,
          archGateway: queues.archGateway,
          swapQuoter: queues.swapQuoter,
          depositSwapAsker: queues.depositSwapAsker,
          ownSwapGas: queues.ownSwapGas,
          walletLooker: queues.walletLooker,
          snapshotTrigger: new QueueSnapshotTrigger(queues.queue),
          walletLookups: new QueueWalletLookups(queues.lookupQueue, queues.lookupEvents, (error) =>
            logger.warn?.(error),
          ),
        }
      : {}),
  });
  logger.warn = (error) => {
    app.log.warn({ err: error }, 'wallet lookup not answered');
  };
  if (!config.signer) app.log.warn('SIGNER_URL not set: managed wallets (Agents) are unavailable');
  if (!config.telegramBot) app.log.warn('TELEGRAM_BOT_USERNAME not set: linking a Telegram chat is unavailable');
  // A locked signer after a restart is told to the operator on Telegram (ADR 0043).
  const stopSignerWatch = signer
    ? startSignerWatch(
        new SignerWatch({
          state: () => signer.state(),
          raise: (alert, once) => raiseOperatorAlert(database.db, alert, once),
          warn: (error) => {
            app.log.warn({ err: error }, 'signer alert not queued');
          },
        }),
      )
    : undefined;
  // A nightly backup that did not run is told to the operator on Telegram (ADR 0013, Agents 4-1).
  const stopBackupWatch = config.backupDir
    ? startPeriodic(
        new BackupWatch({
          folder: new DiskBackupFolder(config.backupDir),
          raise: (alert, once) => raiseOperatorAlert(database.db, alert, once),
          warn: (error) => {
            app.log.warn({ err: error }, 'backup check failed');
          },
        }),
        BACKUP_WATCH_MS,
      )
    : undefined;
  if (!redis) app.log.warn('VALKEY_URL not set: WebAuthn sessions and rate limits kept in memory (development only)');

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    stopSignerWatch?.();
    stopBackupWatch?.();
    await app.close();
    await queues?.close();
    await database.close();
    if (redis) await redis.quit();
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      shutdown(signal).catch((error: unknown) => {
        app.log.error({ err: error }, 'shutdown failed');
        process.exitCode = 1;
      });
    });
  }

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  // Configuration and connection errors: message only, never connection strings.
  const message = error instanceof Error ? redactUrls(error.message) : 'error';
  console.error(`API failed to start: ${message}`);
  process.exitCode = 1;
});
