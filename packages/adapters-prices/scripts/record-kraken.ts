/**
 * Records the Kraken fixture (no key needed): the dollar markets of the swaps' coins, ONCE.
 * Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:kraken`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEPOSIT_SWAP_COINS } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch } from '@defigents/providers/testing';
import { KrakenPrices } from '../src/kraken.ts';

const recorder = recordingFetch([]);
const { prices } = await new KrakenPrices({
  http: new HttpClient(new ProviderGate('kraken', DEFAULT_GATE_POLICY), { fetch: recorder.fetch }),
}).getPrices({ assets: Object.values(DEPOSIT_SWAP_COINS).map((c) => c.asset) });
writeFileSync(
  resolve(import.meta.dirname, '../fixtures/kraken.json'),
  `${JSON.stringify(recorder.exchanges, null, 2)}\n`,
);
console.warn(`saved fixtures/kraken.json (${String(prices.length)} prices)`);
