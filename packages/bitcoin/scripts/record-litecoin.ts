/**
 * Records the Litecoin fixtures from litecoinspace.org's Esplora API (no key needed), ONCE: balance
 * and activity of a public mining pool's payout address, then two history steps with one older
 * page each. Transactions keep only the fields the adapter reads.
 * Run manually: `pnpm --filter @defigents/bitcoin record-fixtures:litecoin`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  EsploraActivity,
  EsploraBalances,
  EsploraHistory,
  LITECOIN,
  LITECOIN_MAINNET,
  LITECOINSPACE_API,
} from '../src/index.ts';
import { LTC_POOL_ADDRESS } from '../src/test-wallets.ts';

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

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('litecoinspace', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000 }), {
  fetch: recorder.fetch,
});
const options = { id: 'litecoinspace', http, baseUrl: LITECOINSPACE_API, network: LITECOIN };
const wallet = walletAddress('bip122', LTC_POOL_ADDRESS);
const chains = [LITECOIN_MAINNET];
const balances = await new EsploraBalances(options).getBalances({ wallet, chains });
await new EsploraActivity(options).getActivity({ wallet, chains });
console.warn(`balances ${String(balances.balances.length)}`);
save('litecoinspace-account.json', [...recorder.exchanges]);

recorder.exchanges.length = 0;
const history = new EsploraHistory({ ...options, id: 'litecoinspace-history', backfillPages: 1 });
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: LITECOIN_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: LITECOIN_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);
save('litecoinspace-history.json', { states: { first: first.state }, exchanges: recorder.exchanges.map(trim) });
