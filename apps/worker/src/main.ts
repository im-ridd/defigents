import { createDatabase } from '@defigents/db';
import { systemClock } from '@defigents/providers';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadConfig } from './config.ts';
import { errorText, log } from './log.ts';
import { PostgresPortfolioStore } from './postgres-store.ts';
import { LOOKUP_QUEUE } from '@defigents/jobs';
import { createLookupProcessor } from './jobs/lookup-jobs.ts';
import { createProcessor, QUEUE_NAME, scheduleRecurringJobs } from './queue.ts';
import { buildServices, KNOWN_TOKENS_PER_CHAIN } from './services.ts';
import { ValkeyQuotaStore } from './valkey-quota-store.ts';

/**
 * Worker process (ADR 0008): one process, concurrency 1. Providers are rate-limited anyway, and a
 * single process keeps the in-memory rate limiters exact; budgets live in Valkey.
 */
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
    knownTokens: (chain) => store.knownTokens(chain, KNOWN_TOKENS_PER_CHAIN),
  });
  const deps = { store, services, clock: systemClock, discoveryIntervalMs: config.discoveryIntervalMs };
  const settings = { snapshotIntervalMs: config.snapshotIntervalMs, pricesIntervalMs: config.pricesIntervalMs };

  const queue = new Queue(QUEUE_NAME, { connection: redis });
  await scheduleRecurringJobs(queue, settings);
  const worker = new Worker(QUEUE_NAME, createProcessor(queue, deps, settings), { connection: redis, concurrency: 1 });
  worker.on('failed', (job, error) => {
    log.warn('job fallito', { job: job?.name, attempts: job?.attemptsMade, error: errorText(error) });
  });
  worker.on('error', (error) => {
    log.error('errore del worker', { error: errorText(error) });
  });
  // Lookups answer a user who is waiting: their own queue, never behind snapshots (ADR 0016).
  const lookups = new Worker(LOOKUP_QUEUE, createLookupProcessor(services.lookups), {
    connection: redis,
    concurrency: 4,
  });
  lookups.on('error', (error) => {
    log.error('lookup worker error', { error: errorText(error) });
  });
  log.info('worker avviato', {
    snapshotMinutes: config.snapshotIntervalMs / 60_000,
    pricesMinutes: config.pricesIntervalMs / 60_000,
    providers: Object.entries(config.keys)
      .filter(([, key]) => key !== undefined)
      .map(([name]) => name),
  });

  const shutdown = async (signal: string): Promise<void> => {
    log.info('arresto del worker', { signal });
    await worker.close();
    await lookups.close();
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
