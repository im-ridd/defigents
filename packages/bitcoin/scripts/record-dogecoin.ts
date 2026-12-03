/**
 * Records the Dogecoin fixtures from BlockCypher (no key needed), ONCE: balance and activity of a
 * public rich-list address, then two history steps with small pages (fixtures stay small).
 * Run manually: `pnpm --filter @defigents/bitcoin record-fixtures:dogecoin`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import {
  BLOCKCYPHER_DOGE_API,
  BlockCypherActivity,
  BlockCypherBalances,
  BlockCypherHistory,
  DOGECOIN_MAINNET,
} from '../src/index.ts';
import { DOGE_RICH_ADDRESS } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('blockcypher', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const options = { id: 'blockcypher', http, baseUrl: BLOCKCYPHER_DOGE_API };
const wallet = walletAddress('bip122', DOGE_RICH_ADDRESS);

const report = await new BlockCypherBalances(options).getBalances({ wallet, chains: [DOGECOIN_MAINNET] });
const activity = await new BlockCypherActivity(options).getActivity({ wallet, chains: [DOGECOIN_MAINNET] });
console.warn(`balances ${String(report.balances.length)}, active ${String(activity.active.length)}`);
save('blockcypher-doge-balance.json', [...recorder.exchanges]);

recorder.exchanges.length = 0;
const history = new BlockCypherHistory({ ...options, id: 'blockcypher-history', pageSize: 20, backfillPages: 1 });
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: DOGECOIN_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: DOGECOIN_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);
save('blockcypher-doge-history.json', { states: { first: first.state }, exchanges: [...recorder.exchanges] });
