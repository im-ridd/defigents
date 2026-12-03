/**
 * Records the public fixture of HTX (no key needed), ONCE: the market tickers, cut to a few coins.
 * Private endpoints are never recorded: their answers are the user's balances. Their tests use
 * answers built from the examples of HTX's API documentation.
 * Run manually: `pnpm --filter @defigents/exchanges record-fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { HtxPrices } from '../src/index.ts';
import { cexAssetId } from '@defigents/core';

const KEPT = new Set(['btcusdt', 'ethusdt', 'htxusdt', 'usdcusdt', 'trxusdt']);
const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('htx', DEFAULT_GATE_POLICY), { fetch: recorder.fetch });
const report = await new HtxPrices({ http }).getPrices({
  assets: ['BTC', 'ETH', 'USDT', 'NOPE'].map((s) => cexAssetId('htx', s)),
});
console.warn(`prices ${String(report.prices.length)}`);
const cut = (e: RecordedExchange): RecordedExchange => {
  const body = e.response.body as { data?: { symbol: string }[] };
  const data = (body.data ?? []).filter((t) => KEPT.has(t.symbol));
  return { ...e, response: { ...e.response, body: { ...body, data } } };
};
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'htx-tickers.json'), `${preciseJson(recorder.exchanges.map(cut), 2)}\n`);
console.warn('saved fixtures/htx-tickers.json');
