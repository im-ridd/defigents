/**
 * Records the Tron history fixture from TronGrid, ONCE (works without a key; uses TRONGRID_API_KEY
 * from the root .env when present): two steps of TronGridHistory with tiny pages on the public
 * "black hole" address, never the user's wallets.
 * Run manually: `pnpm --filter @defigents/tron record-fixtures:history`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TRON_MAINNET, TRONGRID_GATE, TronGridHistory } from '../src/index.ts';
import { BLACK_HOLE } from '../src/test-wallets.ts';

const PAGE = 3;
const PER_STEP = 3;
type Json = Record<string, unknown>;

/** Only the fields the adapter reads: signatures and raw hex are large and never used. */
function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Json;
  if (Array.isArray(body.data)) {
    const data = (body.data as Json[]).map(({ txID, transaction_id, block_timestamp, token_info }) => ({
      txID,
      transaction_id,
      block_timestamp,
      token_info,
    }));
    return { ...exchange, response: { ...exchange.response, body: { ...body, data } } };
  }
  const rest = Object.fromEntries(
    Object.entries(body).filter(([key]) => key !== 'signature' && key !== 'raw_data_hex'),
  );
  return { ...exchange, response: { ...exchange.response, body: rest } };
}

const rawKey = process.env.TRONGRID_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const history = new TronGridHistory({
  apiKey,
  http: new HttpClient(new ProviderGate('trongrid', { ...DEFAULT_GATE_POLICY, ...TRONGRID_GATE }), {
    fetch: recorder.fetch,
    preciseIntegers: true,
  }),
  pageSize: PAGE,
  transactionsPerStep: PER_STEP,
});
const wallet = walletAddress('tron', BLACK_HOLE);
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: TRON_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: TRON_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'trongrid-history.json'),
  `${preciseJson({ pageSize: PAGE, perStep: PER_STEP, states: { first: first.state }, exchanges: recorder.exchanges.filter((e) => e.response.status === 200).map(trim) }, 2)}\n`,
);
console.warn('saved fixtures/trongrid-history.json');
