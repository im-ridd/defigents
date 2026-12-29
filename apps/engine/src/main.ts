import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import {
  ARCH_VENUE,
  HYPERLIQUID_VENUE,
  IMPERIAL_VENUE,
  PACIFICA_VENUE,
  venueOfMarket,
  type AssetId,
} from '@defigents/core';
import { claimEngineLeases, createDatabase, releaseEngineLeases } from '@defigents/db';
import { AGENTS_QUEUE, ENGINE_ORDERS_CHANNEL, engineWakeSchema } from '@defigents/jobs';
import { venueCosts } from '@defigents/strategies';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { archParts } from './arch.ts';
import type { BotMarketData } from './bots/market-data.ts';
import { PostgresBotStore } from './bots/postgres-bot-store.ts';
import { WalletBots, type BotDeps } from './bots/wallet-bots.ts';
import { ConfigError, EngineOffError, loadConfig, type EngineConfig } from './config.ts';
import { botMarketData, hyperliquidParts } from './hyperliquid.ts';
import { imperialParts } from './imperial.ts';
import { errorText, log } from './log.ts';
import { OwnSwaps } from './own-swaps.ts';
import { pacificaParts } from './pacifica.ts';
import { PostgresOwnSwapStore } from './postgres-own-swap-store.ts';
import { PostgresEngineStore } from './postgres-store.ts';
import { PostgresSwapStore } from './postgres-swap-store.ts';
import { WalletRunner, type WalletWork } from './runner.ts';
import { HttpEngineSigner, type KeySigner } from './signer-client.ts';
import { Supervisor } from './supervisor.ts';
import { QueueSwapNetwork } from './swap-network.ts';
import { SwapPrices, type SwapPriceDeps } from './swap-prices.ts';
import { SwapExecutor, type SwapDeps } from './swaps.ts';
import { VenueDesk, type DeskShared } from './venue-desk.ts';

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
  return { deps, network, close };
}

/** How often the swaps through addresses of ours whose time has come are looked for. */
const OWN_SWAPS_MS = 2000;

/** Carries them on for as long as the engine runs (ADR 0063); returns how to stop, once what is under way is saved. */
function startOwnSwaps(ownSwaps: OwnSwaps): () => Promise<void> {
  const timer = setInterval(() => {
    ownSwaps.kick();
  }, OWN_SWAPS_MS);
  return async () => {
    clearInterval(timer);
    await ownSwaps.idle();
  };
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

/** What the bots that trade on a desk's venue run on; undefined where bots do not trade. */
function botDepsOf(desk: VenueDesk, shared: Pick<BotDeps, 'store' | 'data' | 'mark'>): BotDeps | undefined {
  const { info, venue, instruments, limits, store: orders } = desk.deps;
  const costs = venueCosts(info.venue);
  if (costs === undefined) return undefined;
  return {
    ...shared,
    venue: info,
    instrumentOf: (market) => instruments.get(market),
    costs,
    engine: { priceBandBps: limits.priceBandBps, maxDataAgeMs: limits.maxDataAgeMs },
    // A live bot's orders meet the same caps as the user's (the signer's): the bot refuses first, saying why.
    platform: {
      maxOrderNotional: limits.maxOrderNotional,
      maxMarketExposure: limits.maxMarketExposure,
      maxLeverage: limits.maxLeverage,
    },
    orders,
    scope: { venue: venue.venue, network: venue.network },
    now: Date.now,
  };
}

/** Every venue the engine serves, each with its desk. */
function venuesOf(config: EngineConfig, shared: DeskShared, keySigner: KeySigner) {
  const { venue, stream, api } = hyperliquidParts(config);
  const hyperliquid = new VenueDesk({ ...shared, info: HYPERLIQUID_VENUE, venue, stream });
  const { funding, ...pacifica } = pacificaParts(config.network);
  const desks = [hyperliquid, new VenueDesk({ ...shared, info: PACIFICA_VENUE, ...pacifica })];
  // Imperial and Arch are traded on mainnet only.
  if (config.network !== 'mainnet') return { hyperliquid, desks, api, funding, imperial: undefined };
  const imperial = imperialParts(config.heliusKey);
  desks.push(
    new VenueDesk({ ...shared, info: IMPERIAL_VENUE, ...imperial }),
    new VenueDesk({ ...shared, info: ARCH_VENUE, ...archParts(), keySigner }),
  );
  return { hyperliquid, desks, api, funding, imperial };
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
  const shared = { store, signer, limits: config.manualLimits, now: () => new Date() };
  const { hyperliquid, desks, api, funding, imperial } = venuesOf(config, shared, signer);
  const markOf = (market: AssetId) =>
    desks.find((desk) => desk.deps.info === venueOfMarket(market))?.deps.prices.mark(market) ?? null;
  const botData = botMarketData(config, api, database.db, [funding]);
  const botShared = { store: new PostgresBotStore(database.db), data: botData, mark: markOf };
  const botDeps = new Map(desks.map((desk) => [desk, botDepsOf(desk, botShared)]));
  const swapBase = { store: new PostgresSwapStore(database.db), wallets: store, signer, now: () => new Date() };
  // Swap orders follow the perps' mids only where they are mainnet prices; elsewhere they ask quotes.
  const mark = config.network === 'mainnet' ? (market: AssetId) => hyperliquid.deps.prices.mark(market) : undefined;
  const swaps = config.valkeyUrl === undefined ? undefined : swapsOf(config.valkeyUrl, swapBase, mark);
  if (!swaps) log.info('swaps off', { reason: 'VALKEY_URL is not set' });
  const stopOwnSwaps =
    swaps &&
    startOwnSwaps(
      new OwnSwaps({
        store: new PostgresOwnSwapStore(database.db),
        network: swaps.network,
        signer,
        now: () => new Date(),
      }),
    );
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
        const deps = botDeps.get(desk);
        const bots = deps && new WalletBots(deps, ref);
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
    // The last orders have left: the sign-in codes go back.
    await imperial?.close();
    await Promise.all([...swapExecutors.values()].map((e) => e.idle()));
    await stopOwnSwaps?.();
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
