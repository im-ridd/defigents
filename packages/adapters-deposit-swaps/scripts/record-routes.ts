/**
 * Records the fixtures of the routes between networks that we would sign (ADR 0063), ONCE: a quote, an amount
 * too small and one too large. Run manually: `pnpm --filter @defigents/adapters-deposit-swaps record-routes`.
 * It asks prices only, for public addresses, and needs no key.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CrossChainRoutes } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, preciseJson, recordingFetch } from '@defigents/providers/testing';
import { ACROSS_ANSWERED_STATUSES, AcrossRoutes } from '../src/across.ts';
import { MAYAN_ANSWERED_STATUSES, MayanRoutes } from '../src/mayan.ts';
import { ROUTE_REQUESTS } from '../src/test-requests.ts';

type Service = keyof typeof ROUTE_REQUESTS;
type Make = (http: HttpClient, clock: ManualClock) => CrossChainRoutes;

async function record(service: Service, answeredStatuses: readonly number[], make: Make): Promise<void> {
  const recordedAt = Date.now();
  const recorder = recordingFetch([]);
  const http = new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
    fetch: recorder.fetch,
    answeredStatuses,
  });
  const routes = make(http, new ManualClock(recordedAt));
  for (const { sell, buy, amount, refundTo, recipient } of Object.values(ROUTE_REQUESTS[service])) {
    const outcome = await routes
      .quote({ sell, buy, amount, sender: refundTo, recipient, slippageBps: 100 })
      .then((quote) => `${quote.expectedBuy}`)
      .catch(String);
    console.warn(`${service}: ${outcome}`);
  }
  const data = { recordedAt: new Date(recordedAt).toISOString(), exchanges: recorder.exchanges };
  writeFileSync(resolve(import.meta.dirname, `../fixtures/${service}.json`), `${preciseJson(data, 2)}\n`);
}

await Promise.all([
  record('across', ACROSS_ANSWERED_STATUSES, (http, clock) => new AcrossRoutes({ http, clock })),
  record('mayan', MAYAN_ANSWERED_STATUSES, (http, clock) => new MayanRoutes({ http, clock })),
]);
