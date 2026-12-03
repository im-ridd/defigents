/**
 * Records the Kaspa fixtures from the public REST API (no key needed), ONCE: balance and activity
 * of a public rich-list address, then two history steps with small pages.
 * Run manually: `pnpm --filter @defigents/kaspa record-fixtures`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import {
  KASPA_API,
  KASPA_MAINNET,
  KaspaActivity,
  KaspaApi,
  KaspaBalances,
  KaspaHistory,
  KaspaScan,
} from '../src/index.ts';
import { KASPA_RICH_ADDRESS, TEST_KPUB } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('kaspa-api', { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const api = new KaspaApi(http, KASPA_API);
const wallet = walletAddress('kaspa', `kaspa:${KASPA_RICH_ADDRESS}`);
const chains = [KASPA_MAINNET];
const balances = await new KaspaBalances({ id: 'kaspa-api', api }).getBalances({ wallet, chains });
const activity = await new KaspaActivity({ id: 'kaspa-api', api }).getActivity({ wallet, chains });
console.warn(`balances ${String(balances.balances.length)}, active ${String(activity.active.length)}`);
save('kaspa-account.json', [...recorder.exchanges]);

recorder.exchanges.length = 0;
const history = new KaspaHistory({ id: 'kaspa-history', api, pageSize: 4, backfillPages: 1 });
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: KASPA_MAINNET, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: KASPA_MAINNET, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);
save('kaspa-history.json', { states: { first: first.state }, exchanges: [...recorder.exchanges] });

// An extended key: the scan of its branches, the balances of the used addresses, two history steps.
recorder.exchanges.length = 0;
const keyWallet = walletAddress('kaspa', TEST_KPUB);
const scan = new KaspaScan(api);
const keyBalances = await new KaspaBalances({ id: 'kaspa-api', api, scan }).getBalances({ wallet: keyWallet, chains });
const used = await scan.used(TEST_KPUB, Date.now());
console.warn(`kpub: used ${String(used.length)}, balances ${String(keyBalances.balances.length)}`);
const keyHistory = new KaspaHistory({ id: 'kaspa-history', api, scan, pageSize: 4, backfillPages: 2 });
const keyFirst = await keyHistory.syncStep({ wallet: keyWallet, chain: KASPA_MAINNET, known });
console.warn(`kpub first: ${String(keyFirst.transactions.length)} tx`);
save('kaspa-kpub.json', { states: { first: keyFirst.state }, exchanges: [...recorder.exchanges] });
