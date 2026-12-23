import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { claimEngineLeases, createDatabase, releaseEngineLeases, type Database } from '@defigents/db';
import type { AssetId } from '@defigents/core';
import {
  HyperliquidApi,
  HyperliquidCandles,
  HyperliquidExchange,
  HyperliquidFundingHistory,
  HyperliquidMarketStream,
  HyperliquidVenue,
  WeightBudget,
} from '@defigents/hyperliquid';
import { AGENTS_QUEUE, ENGINE_ORDERS_CHANNEL, engineWakeSchema } from '@defigents/jobs';
import { DEFAULT_GATE_POLICY, GateRegistry, HttpClient, systemClock } from '@defigents/providers';
import { costModelSchema, HYPERLIQUID_BASE_COSTS } from '@defigents/strategies';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { BotMarketData } from './bots/market-data.ts';
import { PostgresBotStore } from './bots/postgres-bot-store.ts';
import { PostgresCandleHistory } from './bots/postgres-candle-history.ts';
import { WalletBots, type BotDeps } from './bots/wallet-bots.ts';
import { ConfigError, EngineOffError, loadConfig, type EngineConfig } from './config.ts';
import type { TraderDeps } from './deps.ts';
import { ExitManager } from './exits.ts';
import { Flattener } from './flatten.ts';
import { LiquidationGuardian } from './guard.ts';
import { errorText, log } from './log.ts';
import { InstrumentBook, PriceBoard } from './market.ts';
import { PostgresEngineStore } from './postgres-store.ts';
import { PostgresSwapStore } from './postgres-swap-store.ts';
import { Reconciler } from './reconciler.ts';
import { eachOf, WalletRunner } from './runner.ts';
import { OrderSender } from './sender.ts';
import { HttpEngineSigner } from './signer-client.ts';
import { Supervisor } from './supervisor.ts';
import { QueueSwapNetwork } from './swap-network.ts';
import { SwapPrices, type SwapPriceDeps } from './swap-prices.ts';
import { SwapExecutor, type SwapDeps } from './swaps.ts';

/**
 * The execution engine (ADR 0042): sends the orders of the managed wallets it holds a lease on,
 * through the signer, and keeps them in step with Hyperliquid. One process; a second one started
 * by mistake finds every wallet taken and waits.
 */

function venueOf(config: EngineConfig): { readonly venue: HyperliquidVenue; readonly api: HyperliquidApi } {
  const gates = new GateRegistry({
    // The weight budget paces the reads; a few quick retries for a hiccup.
    hyperliquid: { ...DEFAULT_GATE_POLICY, minIntervalMs: 50 },
    // Never retried: a send without an answer is looked up by its id, never sent again blind.
    'hyperliquid-exchange': {
      ...DEFAULT_GATE_POLICY,
      minIntervalMs: 0,
      maxAttempts: 1,
      breaker: { failureThreshold: 20, cooldownMs: 30_000 },
    },
  });
  const http = (service: string, timeoutMs?: number) => new HttpClient(gates.gate(service), { timeoutMs });
  const network = config.network;
  const api = new HyperliquidApi({
    info: http('hyperliquid'),
    stats: http('hyperliquid-stats', 120_000),
    budget: new WeightBudget(config.hyperliquidWeightPerMinute, systemClock),
    network,
  });
  const exchange = new HyperliquidExchange({ http: http('hyperliquid-exchange', 15_000), network });
  return { venue: new HyperliquidVenue({ id: `hyperliquid-venue-${network}`, network, api, exchange }), api };
}

/** The bots' market data: the stored history, then the venue's candles and funding (Agents 4-6). */
function botDataOf(config: EngineConfig, api: HyperliquidApi, database: Database): BotMarketData {
  const network = config.network;
  return new BotMarketData({
    history: new PostgresCandleHistory(database),
    venue: new HyperliquidCandles({ id: `hyperliquid-candles-${network}`, network, api }),
    funding: new HyperliquidFundingHistory({ id: `hyperliquid-funding-${network}`, api }),
    now: Date.now,
    onError: (what, error) => {
      log.warn('bot market data', { what, error: errorText(error) });
    },
    onMissing: ({ market, interval, count, first }) => {
      log.warn('bot candles missing', { market, interval, count, first: first.toISOString() });
    },
  });
}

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
  const { venue, api } = venueOf(config);
  const instruments = new InstrumentBook(venue);
  await instruments.refresh();
  const holder = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  // Filled in below: the price board and the supervisor need each other.
  const supervisor: { current?: Supervisor } = {};
  const prices = new PriceBoard({
    markets: () => instruments.markets(),
    onReconnect: () => supervisor.current?.reconcileAll(),
  });
  const store = new PostgresEngineStore(database.db);
  const signer = new HttpEngineSigner(config.signer);
  const deps: TraderDeps = {
    store,
    venue,
    venueName: 'Hyperliquid',
    signer,
    instruments,
    prices,
    limits: config.manualLimits,
    now: () => new Date(),
  };
  const botData = botDataOf(config, api, database.db);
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
    runnerOf: (ref, leaseValid) => {
      const sender = new OrderSender(deps, ref);
      const reconciler = new Reconciler(deps, ref);
      const exits = new ExitManager(deps, ref);
      const flattener = new Flattener(deps, ref);
      const guard = new LiquidationGuardian(deps, ref);
      const bots = new WalletBots(botDeps, ref);
      const swapper = swaps ? new SwapExecutor(swaps.deps, ref, leaseValid) : undefined;
      if (swapper) swapExecutors.set(ref.walletId, swapper);
      const work = {
        // A flatten places its closes and asks its cancels first: they leave in the same round.
        // Swaps run beside it and are not waited for: a route takes seconds.
        send: () => {
          swapper?.kick();
          bots.reloadSoon();
          return eachOf(ref.walletId, 'send', [
            () => flattener.run(),
            () => sender.sendCancels(),
            () => sender.sendPending(),
          ]);
        },
        manage: () => eachOf(ref.walletId, 'manage', [() => guard.run(), () => exits.run(), () => bots.run()]),
        reconcile: () => reconciler.run(),
      };
      return new WalletRunner(ref, work, leaseValid);
    },
    reconcileMs: config.reconcileMs,
  });
  supervisor.current = running;
  const stream = new HyperliquidMarketStream({
    id: `hyperliquid-stream-${config.network}`,
    network: config.network,
    onEvent: (event, details) => {
      if (event !== 'open') log.warn(`price stream ${event}`, details);
    },
  });
  const stopStream = stream.listen(prices);
  const redis =
    config.valkeyUrl === undefined
      ? undefined
      : wakeListener(config.valkeyUrl, (id) => {
          running.wake(id);
        });
  await running.start();
  const stopCandles = pollEverySecond(botData);
  log.info('engine started', { network: config.network, holder, wallets: running.wallets().length });

  const shutdown = async (signal: string): Promise<void> => {
    log.info('engine stopping', { signal });
    stopStream();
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
