/**
 * Records the Pacifica fixtures from the public API (no key needed), ONCE: the overview and the
 * value over time of a public account with open positions, the overview of an address without an
 * account, and the refusal of a withdrawal with a made-up signature. The markets and their prices
 * are cut to the first ones and those of the account. Run manually:
 * `pnpm --filter @defigents/pacifica record-fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VenueRefusedError } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  PACIFICA_READ_STATUSES,
  PACIFICA_REFUSAL_STATUSES,
  PacificaApi,
  PacificaExchange,
  PacificaVenueAccounts,
} from '../src/index.ts';
import { NO_ACCOUNT, PUBLIC_ACCOUNT, UNSIGNED_WITHDRAWAL } from '../src/test-addresses.ts';

const MARKETS_KEPT = 10;

const recorder = recordingFetch([]);
const http = (answeredStatuses: readonly number[]): HttpClient =>
  new HttpClient(new ProviderGate('pacifica', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000, maxAttempts: 1 }), {
    fetch: recorder.fetch,
    answeredStatuses,
  });
const accounts = new PacificaVenueAccounts({
  id: 'pacifica-accounts',
  network: 'mainnet',
  api: new PacificaApi({ http: http(PACIFICA_READ_STATUSES), network: 'mainnet' }),
  exchange: new PacificaExchange({ http: http(PACIFICA_REFUSAL_STATUSES), network: 'mainnet' }),
});

const overview = await accounts.overview(PUBLIC_ACCOUNT);
await accounts.valueHistory(PUBLIC_ACCOUNT);
await accounts.overview(NO_ACCOUNT);
await accounts.submitAccountAction(UNSIGNED_WITHDRAWAL).catch((error: unknown) => {
  if (!(error instanceof VenueRefusedError)) throw error;
  console.warn(`refused: ${error.message}`);
});

const held = new Set(overview.positions.map((p) => p.market.split(':').at(-1)));
/** The markets of the account and the first others, in answers that list them all. */
function trimmed(exchange: RecordedExchange): RecordedExchange {
  if (!/\/info(?:\/prices)?$/.test(exchange.request.url)) return exchange;
  const body = exchange.response.body as { data: { symbol: string }[] };
  const data = body.data.filter((m, i) => i < MARKETS_KEPT || held.has(m.symbol));
  return { ...exchange, response: { ...exchange.response, body: { ...body, data } } };
}

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
const exchanges = recorder.exchanges.map(trimmed);
writeFileSync(resolve(dir, 'pacifica-accounts.json'), `${preciseJson({ exchanges }, 2)}\n`);
console.warn(`saved fixtures/pacifica-accounts.json (${String(exchanges.length)} exchanges)`);
