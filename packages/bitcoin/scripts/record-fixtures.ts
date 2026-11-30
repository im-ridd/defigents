/**
 * Records the fixtures of the contract tests from Blockstream's Esplora (no key needed), ONCE.
 * Run manually: `pnpm --filter @defigents/bitcoin record-fixtures`. Only public test data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { BITCOIN_MAINNET, BLOCKSTREAM_API, EsploraActivity, EsploraBalances } from '../src/index.ts';
import { BIP84_TEST_ZPUB, GENESIS_ADDRESS } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('blockstream', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
  fetch: recorder.fetch,
});
const options = { id: 'blockstream', http, baseUrl: BLOCKSTREAM_API };
for (const [name, address] of [
  ['genesis', GENESIS_ADDRESS],
  ['bip84-test-zpub', BIP84_TEST_ZPUB],
] as const) {
  recorder.exchanges.length = 0;
  const wallet = walletAddress('bip122', address);
  const report = await new EsploraBalances(options).getBalances({ wallet, chains: [BITCOIN_MAINNET] });
  const activity = await new EsploraActivity(options).getActivity({ wallet, chains: [BITCOIN_MAINNET] });
  console.warn(
    `${name}: saldi ${report.balances.length}, fallite ${report.failed.map((f) => f.reason).join('; ')}, attiva ${activity.active.length}, chiamate ${recorder.exchanges.length}`,
  );
  save(`blockstream-${name}.json`, [...recorder.exchanges]);
}
