/**
 * Records the Tronscan fixture, ONCE (needs TRONSCAN_API_KEY in the root .env; the key travels in a
 * header and is never written): the newest page of internal calls of the public "black hole"
 * address, the page after it and a catch-up from the newest call. Never the user's wallets.
 * Rows keep only the fields the adapter reads.
 * Run manually: `pnpm --filter @defigents/tron record-fixtures:tronscan`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TronscanInternalCalls } from '../src/index.ts';
import { BLACK_HOLE } from '../src/test-wallets.ts';

function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { data?: { hash: string; timestamp: number }[] };
  const data = (body.data ?? []).map(({ hash, timestamp }) => ({ hash, timestamp }));
  return { ...exchange, response: { ...exchange.response, body: { data } } };
}

const apiKey = process.env.TRONSCAN_API_KEY?.trim();
if (!apiKey) throw new Error('TRONSCAN_API_KEY missing');
const recorder = recordingFetch([apiKey]);
const index = new TronscanInternalCalls({
  apiKey,
  http: new HttpClient(new ProviderGate('tronscan', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
    fetch: recorder.fetch,
  }),
});
const first = await index.page(BLACK_HOLE, { offset: 0 });
const oldest = Math.min(...first.calls.map((c) => c.timestamp));
const skip = first.calls.filter((c) => c.timestamp === oldest).length;
const second = await index.page(BLACK_HOLE, { until: oldest, offset: skip });
const newest = Math.max(...first.calls.map((c) => c.timestamp));
const caught = await index.page(BLACK_HOLE, { from: newest, offset: 0 });
console.warn(`pages: ${String(first.calls.length)}, ${String(second.calls.length)}, ${String(caught.calls.length)}`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'tronscan-internal.json'),
  `${preciseJson({ exchanges: recorder.exchanges.filter((e) => e.response.status === 200).map(trim) }, 2)}\n`,
);
console.warn('saved fixtures/tronscan-internal.json');
