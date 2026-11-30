import { createDatabase } from '@defigents/db';
import { PORTFOLIO_QUEUE } from '@defigents/jobs';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { MemoryFlowStore, type FlowStore } from './auth/flows.ts';
import { ValkeyFlowStore } from './auth/valkey-flow-store.ts';
import { loadConfig } from './config.ts';
import { QueueSnapshotTrigger } from './portfolio/snapshot-trigger.ts';
import { redactUrls } from './redact.ts';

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

  // Producer side of the worker's queue: new wallets are snapshotted right away.
  const queue = redis ? new Queue(PORTFOLIO_QUEUE, { connection: redis }) : undefined;
  const app = await buildApp({
    config,
    db: database.db,
    flows,
    ...(redis ? { redis } : {}),
    ...(queue ? { snapshotTrigger: new QueueSnapshotTrigger(queue) } : {}),
  });
  if (!redis) app.log.warn('VALKEY_URL not set: WebAuthn sessions and rate limits kept in memory (development only)');

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await queue?.close();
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
  const message = error instanceof Error ? redactUrls(error.message) : 'errore';
  console.error(`Avvio API fallito: ${message}`);
  process.exitCode = 1;
});
