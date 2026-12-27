import {
  ARCH_ANSWERED_STATUSES,
  ArchExchange,
  ArchMarkets,
  ArchMarketStream,
  ArchOrders,
  ArchVenue,
  changeKeys,
  keyBookOf,
} from '@defigents/arch';
import type { VenueKeys } from './trading-key.ts';
import { DEFAULT_GATE_POLICY, GateRegistry, HttpClient, systemClock } from '@defigents/providers';
import { log } from './log.ts';

/** Arch as the engine reaches it (Agents 9-6b, ADR 0060): its adapter, its price stream, its trading keys. */
export interface ArchParts {
  readonly venue: ArchVenue;
  readonly stream: ArchMarketStream;
  readonly keys: VenueKeys;
}

export function archParts(): ArchParts {
  const gates = new GateRegistry({
    arch: { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    // Never retried: a send without an answer is looked up, never sent again blind.
    'arch-orders': {
      ...DEFAULT_GATE_POLICY,
      minIntervalMs: 0,
      maxAttempts: 1,
      breaker: { failureThreshold: 20, cooldownMs: 30_000 },
    },
  });
  const http = (gate: 'arch' | 'arch-orders'): HttpClient =>
    new HttpClient(gates.gate(gate), { answeredStatuses: ARCH_ANSWERED_STATUSES, preciseIntegers: true });
  const exchange = new ArchExchange(http('arch'));
  const markets = new ArchMarkets(exchange, systemClock);
  return {
    keys: {
      read: (account) => keyBookOf(exchange, account),
      change: (signed) => changeKeys(exchange, signed),
    },
    venue: new ArchVenue({ id: 'arch-venue', exchange, markets, orders: new ArchOrders(http('arch-orders')) }),
    stream: new ArchMarketStream({
      id: 'arch-stream',
      markets: () => markets.known,
      onEvent: (event, details) => {
        if (event !== 'open') log.warn(`price stream ${event}`, details);
      },
    }),
  };
}
