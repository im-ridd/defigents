/**
 * Records the fixture of the past prices, calling DefiLlama ONCE (no key needed): a few days of
 * Bitcoin and STEEM, and a token no source knows.
 * Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:history`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch } from '@defigents/providers/testing';
import { DefiLlamaPriceHistory } from '../src/index.ts';
import { HISTORY_REQUESTS } from '../src/test-assets.ts';

const recorder = recordingFetch([]);
const history = new DefiLlamaPriceHistory({
  http: new HttpClient(new ProviderGate('defillama', DEFAULT_GATE_POLICY), { fetch: recorder.fetch }),
});
for (const request of HISTORY_REQUESTS) {
  const prices = await history.getDailyPrices(request);
  console.warn(`${request.asset}: ${String(prices.length)} prices`);
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'defillama-history.json'), `${JSON.stringify(recorder.exchanges, null, 2)}\n`);
console.warn('saved fixtures/defillama-history.json');
