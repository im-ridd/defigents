import type { VenueNetwork } from '@defigents/core';
import {
  PACIFICA_READ_STATUSES,
  PACIFICA_REFUSAL_STATUSES,
  PacificaApi,
  PacificaExchange,
  PacificaFundingHistory,
  PacificaMarketStream,
  PacificaOrdersApi,
  PacificaVenue,
} from '@defigents/pacifica';
import { DEFAULT_GATE_POLICY, GateRegistry, HttpClient, systemClock, WeightBudget } from '@defigents/providers';
import { log } from './log.ts';

/** Pacifica as the engine reaches it (Agents 8-4): its adapter with its own read budget, and its stream. */

export interface PacificaParts {
  readonly venue: PacificaVenue;
  readonly stream: PacificaMarketStream;
  /** What its perps paid, for the paper bots that trade there. */
  readonly funding: PacificaFundingHistory;
}

/** Credits the engine reads with, of the hundred a minute each address has: orders and the worker need the rest. */
const READ_CREDITS_PER_MINUTE = 70;

export function pacificaParts(network: VenueNetwork): PacificaParts {
  const gates = new GateRegistry({
    // The budget paces the reads; a few quick retries for a hiccup.
    pacifica: { ...DEFAULT_GATE_POLICY, minIntervalMs: 50 },
    // Never retried: a send without an answer is looked up by its id, never sent again blind.
    'pacifica-exchange': {
      ...DEFAULT_GATE_POLICY,
      minIntervalMs: 0,
      maxAttempts: 1,
      breaker: { failureThreshold: 20, cooldownMs: 30_000 },
    },
  });
  const reads = {
    http: new HttpClient(gates.gate('pacifica'), { answeredStatuses: PACIFICA_READ_STATUSES }),
    network,
    budget: new WeightBudget(READ_CREDITS_PER_MINUTE, systemClock),
  };
  const posts = new HttpClient(gates.gate('pacifica-exchange'), {
    answeredStatuses: PACIFICA_REFUSAL_STATUSES,
    timeoutMs: 15_000,
  });
  const api = new PacificaApi(reads);
  const venue = new PacificaVenue({
    id: `pacifica-venue-${network}`,
    network,
    api,
    orders: new PacificaOrdersApi(reads),
    exchange: new PacificaExchange({ http: posts, network }),
  });
  const stream = new PacificaMarketStream({
    id: `pacifica-stream-${network}`,
    network,
    onEvent: (event, details) => {
      if (event !== 'open') log.warn(`price stream ${event}`, details);
    },
  });
  return { venue, stream, funding: new PacificaFundingHistory({ id: `pacifica-funding-${network}`, api }) };
}
