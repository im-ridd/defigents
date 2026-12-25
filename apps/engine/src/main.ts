import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { HYPERLIQUID_VENUE, PACIFICA_VENUE, type AssetId } from '@defigents/core';
import { claimEngineLeases, createDatabase, releaseEngineLeases } from '@defigents/db';
import { AGENTS_QUEUE, ENGINE_ORDERS_CHANNEL, engineWakeSchema } from '@defigents/jobs';
import { costModelSchema, HYPERLIQUID_BASE_COSTS } from '@defigents/strategies';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { BotMarketData } from './bots/market-data.ts';
import { PostgresBotStore } from './bots/postgres-bot-store.ts';
import { WalletBots, type BotDeps } from './bots/wallet-bots.ts';
import { ConfigError, EngineOffError, loadConfig, type EngineConfig } from './config.ts';
import { hyperliquidBotData, hyperliquidParts } from './hyperliquid.ts';
import { errorText, log } from './log.ts';
import { pacificaParts } from './pacifica.ts';
import { PostgresEngineStore } from './postgres-store.ts';
import { PostgresSwapStore } from './postgres-swap-store.ts';
import { WalletRunner, type WalletWork } from './runner.ts';
import { HttpEngineSigner } from './signer-client.ts';
import { Supervisor } from './supervisor.ts';
import { QueueSwapNetwork } from './swap-network.ts';
import { SwapPrices, type SwapPriceDeps } from './swap-prices.ts';
import { SwapExecutor, type SwapDeps } from './swaps.ts';
import { VenueDesk } from './venue-desk.ts';

/**
 * The execution engine (ADR 0042): sends the orders of the managed wallets it holds a lease on,
 * through the signer, and keeps them in step with the venues, each served by its own desk (ADR
 * 0049). One process; a second one started by mistake finds every wallet taken and waits.
 */

/** Reads the candles that close, every second: a read happens only when a followed candle is due. */
function pollEverySecond(data: BotMarketData): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    data
      .poll()
      .catch((error: unknown) => {
        log.warn('bot candles', { error: errorText(error) });
      })
      .finally(() => {
        busy = false;
      });
  }, 1000);
  return () => {
    clearInterval(timer);
  };
}

function wakeListener(url: string, wake: (walletId: string) => void): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  redis.on('error', (error) => {
    log.warn('valkey', { error: errorText(error) });
  });
  redis.on('message', (_channel: string, text: string) => {
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return;
    }
    const parsed = engineWakeSchema.safeParse(payload);
    if (parsed.success) wake(parsed.data.walletId);
  });
  void redis.subscribe(ENGINE_ORDERS_CHANNEL);
  return redis;
}

/** Swaps go through the worker's queue (Agents 3-8b): without Valkey they stay off. */
function swapsOf(url: string, base: Omit<SwapDeps, 'network' | 'prices'>, mark: SwapPriceDeps['mark']) {
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  redis.on('error', (error) => {
    log.warn('valkey', { error: errorText(error) });
  });
  const queue = new Queue(AGENTS_QUEUE, { connection: redis });
  // QueueEvents blocks: it gets its own connection.
  const events = new QueueEvents(AGENTS_QUEUE, { connection: redis.duplicate({ maxRetriesPerRequest: null }) });
  const network = new QueueSwapNetwork(queue, events);
  const prices = new SwapPrices({ ...(mark ? { mark } : {}), network, now: base.now });
  const deps: SwapDeps = { ...base, network, prices };
  const close = async (): Promise<void> => {
    await events.close();
    await queue.close();
    await redis.quit();
  };
  return { deps, close };
}

/** Swaps run beside the venues and are not waited for: a route takes seconds. */
function swapWork(swapper: SwapExecutor): WalletWork {
  const nothing = (): Promise<boolean> => Promise.resolve(false);
  return {
    send: () => {
      swapper.kick();
      return nothing();
    },
    manage: nothing,
    reconcile: nothing,
  };
}

async function main(): Promise<void> {
  let config: EngineConfig;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof EngineOffError)) throw error;
    log.info('engine off', { reason: error.message });
    return;
  }
  const database = createDatabase({
    connectionString: config.databaseUrl,
    maxConnections: 3,
    applicationName: 'defigents-engine',
  });
  const holder = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const store = new PostgresEngineStore(database.db);
  const signer = new HttpEngineSigner(config.signer);
  const { venue, stream, api } = hyperliquidParts(config);
  const shared = { store, signer, limits: config.manualLimits, now: () => new Date() };
  const hyperliquid = new VenueDesk({ ...shared, info: HYPERLIQUID_VENUE, venue, stream });
  const pacifica = new VenueDesk({ ...shared, info: PACIFICA_VENUE, ...pacificaParts(config.network) });
  /** Every venue the engine serves. */
  const desks: readonly VenueDesk[] = [hyperliquid, pacifica];
  const { instruments, prices } = hyperliquid.deps;
  const botData = hyperliquidBotData(config, api, database.db);
  const botDeps: BotDeps = {
    store: new PostgresBotStore(database.db),
    data: botData,
    instrumentOf: (market) => instruments.get(market),
    mark: (market) => prices.mark(market),
    costs: costModelSchema.parse(HYPERLIQUID_BASE_COSTS),
    engine: { priceBandBps: config.manualLimits.priceBandBps, maxDataAgeMs: config.manualLimits.maxDataAgeMs },
    // A live bot's orders meet the same caps as the user's (the signer's): the bot refuses first, saying why.
    platform: {
      maxOrderNotional: config.manualLimits.maxOrderNotional,
      maxMarketExposure: config.manualLimits.maxMarketExposure,
      maxLeverage: config.manualLimits.maxLeverage,
    },
    orders: store,
    scope: { venue: venue.venue, network: venue.network },
    now: Date.now,
  };
  const swapBase = { store: new PostgresSwapStore(database.db), wallets: store, signer, now: () => new Date() };
  // Swap orders follow the perps' mids only where they are mainnet prices; elsewhere they ask quotes.
  const mark = config.network === 'mainnet' ? (market: AssetId) => prices.mark(market) : undefined;
  const swaps = config.valkeyUrl === undefined ? undefined : swapsOf(config.valkeyUrl, swapBase, mark);
  if (!swaps) log.info('swaps off', { reason: 'VALKEY_URL is not set' });
  /** The swap work of each wallet, waited for on the way out. */
  const swapExecutors = new Map<string, SwapExecutor>();
  const running = new Supervisor({
    holder,
    leases: {
      claim: (who, ttl) => claimEngineLeases(database.db, who, ttl),
      release: (who) => releaseEngineLeases(database.db, who),
    },
    runnersOf: (ref, leaseValid) => {
      const runners = desks.map((desk) => {
        // Bots decide on Hyperliquid's candles and trade there only.
        const bots = desk === hyperliquid ? new WalletBots(botDeps, ref) : undefined;
        return new WalletRunner(ref, desk.workOf(ref, bots), leaseValid, desk.deps.info.slug);
      });
      if (!swaps) return runners;
      const swapper = new SwapExecutor(swaps.deps, ref, leaseValid);
      swapExecutors.set(ref.walletId, swapper);
      return [...runners, new WalletRunner(ref, swapWork(swapper), leaseValid)];
    },
    reconcileMs: config.reconcileMs,
  });
  await Promise.all(
    desks.map((desk) =>
      desk.open(() => {
        running.reconcileVenue(desk.deps.info.slug);
      }),
    ),
  );
  const redis =
    config.valkeyUrl === undefined
      ? undefined
      : wakeListener(config.valkeyUrl, (id) => {
          running.wake(id);
        });
  await running.start();
  const stopCandles = pollEverySecond(botData);
  log.info('engine started', {
    network: config.network,
    holder,
    venues: desks.filter((desk) => desk.ready).map((desk) => desk.deps.info.slug),
    wallets: running.wallets().length,
  });

  const shutdown = async (signal: string): Promise<void> => {
    log.info('engine stopping', { signal });
    for (const desk of desks) desk.close();
    stopCandles();
    await running.stop();
    await Promise.all([...swapExecutors.values()].map((e) => e.idle()));
    await swaps?.close();
    await redis?.quit();
    await database.close();
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      shutdown(signal).then(
        () => process.exit(0),
        (error: unknown) => {
          log.error('unclean stop', { error: errorText(error) });
          process.exit(1);
        },
      );
    });
  }
}

main().catch((error: unknown) => {
  log.error(error instanceof ConfigError ? 'engine config' : 'engine start failed', { error: errorText(error) });
  process.exit(1);
});
