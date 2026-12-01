/**
 * Records the Bitcoin history fixture from Blockstream's Esplora (no key needed), ONCE: two steps of
 * EsploraHistory on the genesis block address (public, still receiving dust), one older page each.
 * Run manually: `pnpm --filter @defigents/bitcoin record-fixtures:history`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { BITCOIN_MAINNET, BLOCKSTREAM_API, EsploraHistory } from '../src/index.ts';
import { GENESIS_ADDRESS } from '../src/test-wallets.ts';

/** Only the fields the adapter reads: scripts and witnesses are large and never used. */
function trimOutput(output: unknown): unknown {
  if (typeof output !== 'object' || output === null) return output;
  const { scriptpubkey_address, value } = output as Record<string, unknown>;
  return { scriptpubkey_address, value };
}

function trimTx(tx: unknown): unknown {
  if (typeof tx !== 'object' || tx === null) return tx;
  const { txid, vin, vout, fee, status } = tx as Record<string, unknown>;
  return {
    txid,
    vin: Array.isArray(vin)
      ? vin.map((input: Record<string, unknown>) => ({
          prevout: trimOutput(input.prevout),
          is_coinbase: input.is_coinbase,
        }))
      : vin,
    vout: Array.isArray(vout) ? vout.map(trimOutput) : vout,
    fee,
    status,
  };
}

function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body;
  return Array.isArray(body) ? { ...exchange, response: { ...exchange.response, body: body.map(trimTx) } } : exchange;
}

const recorder = recordingFetch([]);
const history = new EsploraHistory({
  id: 'blockstream-history',
  http: new HttpClient(new ProviderGate('blockstream', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
    fetch: recorder.fetch,
  }),
  baseUrl: BLOCKSTREAM_API,
  backfillPages: 1,
});
const wallet = walletAddress('bip122', GENESIS_ADDRESS);
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: BITCOIN_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: BITCOIN_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'blockstream-history.json'),
  `${preciseJson({ states: { first: first.state }, exchanges: recorder.exchanges.map(trim) }, 2)}\n`,
);
console.warn('saved fixtures/blockstream-history.json');
