/**
 * Records the Cronos history fixture from its explorer API (ADR 0030), ONCE: two steps of
 * ExplorerHistory with small pages on the WCRO contract (public, busy). Needs
 * CRONOS_EXPLORER_API_KEY in .env; the key becomes `test-key` before anything is written.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:cronos`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { CRONOS_EXPLORER_API, ExplorerHistory, findEvmChain } from '../src/index.ts';
import { sameHead } from './same-head.ts';

const key = process.env.CRONOS_EXPLORER_API_KEY;
if (!key) throw new Error('CRONOS_EXPLORER_API_KEY missing');
const chain = findEvmChain(evmChainId(25));
if (!chain) throw new Error('Cronos missing from the catalog');
const WCRO = '0x5c7f8a570d578ed84e63fdfa7b1ee72deae1ae23';

const recorder = recordingFetch([]);
const history = new ExplorerHistory({
  id: 'cronos-explorer-history',
  http: new HttpClient(new ProviderGate('cronos-explorer', { ...DEFAULT_GATE_POLICY, minIntervalMs: 300 }), {
    fetch: sameHead(recorder.fetch),
  }),
  baseUrl: CRONOS_EXPLORER_API,
  apiKey: key,
  chain,
  pageSize: 5,
  backfillWindows: 1,
});
const wallet = walletAddress('eip155', WCRO);
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const first = await history.syncStep({ wallet, chain: chain.chainId, known });
console.warn(`first: ${String(first.transactions.length)} tx`);
const second = await history.syncStep({ wallet, chain: chain.chainId, known, state: first.state });
console.warn(`second: ${String(second.transactions.length)} tx`);

const text = preciseJson({ states: { first: first.state }, exchanges: recorder.exchanges }, 2).replaceAll(
  key,
  'test-key',
);
if (text.includes(key)) throw new Error('key left in the fixture');
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'cronos-explorer-history.json'), `${text}\n`);
console.warn('saved fixtures/cronos-explorer-history.json');
