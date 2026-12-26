import type { FundingHistoryProvider } from '@defigents/core';
import type { Database } from '@defigents/db';
import {
  HyperliquidApi,
  HyperliquidCandles,
  HyperliquidExchange,
  HyperliquidFundingHistory,
  HyperliquidMarketStream,
  HyperliquidVenue,
} from '@defigents/hyperliquid';
import { DEFAULT_GATE_POLICY, GateRegistry, HttpClient, systemClock, WeightBudget } from '@defigents/providers';
import { BotMarketData } from './bots/market-data.ts';
import { PostgresCandleHistory } from './bots/postgres-candle-history.ts';
import type { EngineConfig } from './config.ts';
import { errorText, log } from './log.ts';

/** Hyperliquid as the engine reaches it: its adapter with its own read budget, its stream, its candles. */

export interface HyperliquidParts {
  readonly venue: HyperliquidVenue;
  readonly stream: HyperliquidMarketStream;
  readonly api: HyperliquidApi;
}

export function hyperliquidParts(config: EngineConfig): HyperliquidParts {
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
  const stream = new HyperliquidMarketStream({
    id: `hyperliquid-stream-${network}`,
    network,
    onEvent: (event, details) => {
      if (event !== 'open') log.warn(`price stream ${event}`, details);
    },
  });
  return { venue: new HyperliquidVenue({ id: `hyperliquid-venue-${network}`, network, api, exchange }), stream, api };
}

/**
 * The bots' market data (Agents 4-6): the stored history, then Hyperliquid's candles, the signals of
 * every bot (ADR 0054); the funding of Hyperliquid and of the other venues bots trade on.
 */
export function botMarketData(
  config: EngineConfig,
  api: HyperliquidApi,
  database: Database,
  otherFunding: readonly FundingHistoryProvider[],
): BotMarketData {
  const network = config.network;
  return new BotMarketData({
    history: new PostgresCandleHistory(database),
    venue: new HyperliquidCandles({ id: `hyperliquid-candles-${network}`, network, api }),
    funding: [new HyperliquidFundingHistory({ id: `hyperliquid-funding-${network}`, api }), ...otherFunding],
    now: Date.now,
    onError: (what, error) => {
      log.warn('bot market data', { what, error: errorText(error) });
    },
    onMissing: ({ market, interval, count, first }) => {
      log.warn('bot candles missing', { market, interval, count, first: first.toISOString() });
    },
  });
}
