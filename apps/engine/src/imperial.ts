import {
  IMPERIAL_READ_STATUSES,
  IMPERIAL_REFUSAL_STATUSES,
  ImperialApi,
  ImperialChain,
  ImperialExchange,
  ImperialMarketStream,
  ImperialVenue,
} from '@defigents/imperial';
import { DEFAULT_GATE_POLICY, GateRegistry, HttpClient } from '@defigents/providers';
import { heliusRpcUrl, SOLANA_PUBLIC_RPC, SolanaAccounts } from '@defigents/solana';
import { errorText, log } from './log.ts';

/**
 * Imperial as the engine reaches it (Agents 9-4, ADR 0057): its adapter, its price stream, and the
 * sign-in codes of the wallets, which live here in memory and nowhere else.
 */

export interface ImperialParts {
  readonly venue: ImperialVenue;
  readonly stream: ImperialMarketStream;
  /** Stops giving back the codes left unused, and gives back every one. */
  readonly close: () => Promise<void>;
}

/** An order at market is answered once it is done or dropped: about a minute at most. */
const ORDER_TIMEOUT_MS = 75_000;
const REVOKE_EVERY_MS = 60_000;

export function imperialParts(heliusKey: string | undefined): ImperialParts {
  const gates = new GateRegistry({
    // 600 calls a minute per address, shared with the worker.
    imperial: { ...DEFAULT_GATE_POLICY, minIntervalMs: 150 },
    // Never retried: a send without an answer is looked up, never sent again blind.
    'imperial-exchange': {
      ...DEFAULT_GATE_POLICY,
      minIntervalMs: 0,
      maxAttempts: 1,
      breaker: { failureThreshold: 20, cooldownMs: 30_000 },
    },
    solana: { ...DEFAULT_GATE_POLICY, minIntervalMs: heliusKey === undefined ? 500 : 120 },
  });
  const api = new ImperialApi({
    http: new HttpClient(gates.gate('imperial'), { answeredStatuses: IMPERIAL_READ_STATUSES }),
  });
  const chain = new ImperialChain(
    new SolanaAccounts({
      http: new HttpClient(gates.gate('solana'), { preciseIntegers: true }),
      url: heliusKey === undefined ? SOLANA_PUBLIC_RPC : heliusRpcUrl(heliusKey),
    }),
  );
  const exchange = new ImperialExchange({
    http: new HttpClient(gates.gate('imperial-exchange'), {
      answeredStatuses: IMPERIAL_REFUSAL_STATUSES,
      timeoutMs: ORDER_TIMEOUT_MS,
    }),
  });
  const timer = setInterval(() => {
    exchange.revokeIdle().catch((error: unknown) => {
      log.warn('imperial sign-ins', { error: errorText(error) });
    });
  }, REVOKE_EVERY_MS);
  return {
    venue: new ImperialVenue({ id: 'imperial-venue', api, chain, exchange }),
    stream: new ImperialMarketStream({
      id: 'imperial-stream',
      onEvent: (event, details) => {
        if (event !== 'open') log.warn(`price stream ${event}`, details);
      },
    }),
    close: async () => {
      clearInterval(timer);
      await exchange.revokeAll();
    },
  };
}
