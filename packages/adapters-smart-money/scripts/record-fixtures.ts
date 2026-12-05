/**
 * Records the Nansen fixtures ONCE: both smart money lists, cut to their first rows and without
 * the nested lists the adapter does not read. Costs 10 credits (the free plan's day).
 * Run manually: `pnpm --filter @defigents/adapters-smart-money record-fixtures` (reads NANSEN_API_KEY
 * from the root .env). The key is replaced by `test-key` in what is saved; the lists are public
 * Nansen data about public traders, no user address.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { NansenSmartTraders } from '../src/index.ts';

const ROWS = 25;
/** Lists inside each row that the adapter does not read. */
const NESTED = new Set(['top_positions', 'top_traded_tokens_info']);
const apiKey = process.env.NANSEN_API_KEY ?? '';
if (apiKey.length === 0) throw new Error('NANSEN_API_KEY is missing');

const recorder = recordingFetch([apiKey]);
const gate = new ProviderGate('nansen', { ...DEFAULT_GATE_POLICY, maxAttempts: 1, minIntervalMs: 1000 });
const traders = await new NansenSmartTraders({
  id: 'nansen',
  apiKey,
  http: new HttpClient(gate, { fetch: recorder.fetch, timeoutMs: 60_000 }),
}).smartTraders();
console.warn(`smart traders: ${traders.length}`);

const trimmed = recorder.exchanges.map((exchange): RecordedExchange => {
  const body = exchange.response.body as { data?: Record<string, unknown>[] };
  const data = (body.data ?? [])
    .slice(0, ROWS)
    .map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !NESTED.has(key))));
  return { ...exchange, response: { ...exchange.response, body: { ...body, data } } };
});
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'nansen-smart-traders.json'), `${preciseJson({ exchanges: trimmed }, 2)}\n`);
console.warn('saved fixtures/nansen-smart-traders.json: check that no key is in it');
