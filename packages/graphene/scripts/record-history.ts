/**
 * Records the history fixtures from the first public Steem and Hive node (no key), ONCE: two steps of
 * GrapheneHistory with small pages on public exchange accounts (never the user's).
 * Run manually: `pnpm --filter @defigents/graphene record-fixtures:history`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { GrapheneHistory, GrapheneNode, HIVE, STEEM } from '../src/index.ts';
import { HISTORY_ACCOUNTS } from '../src/test-accounts.ts';
import { trimHistoryExchange } from './trim.ts';

const PAGE = 30;
const PAGES_PER_STEP = 2;
const recorder = recordingFetch([]);
const states: Record<string, string> = {};
for (const chain of [STEEM, HIVE]) {
  const url = chain.publicNodes[0];
  if (!url) throw new Error(`no public node for ${chain.family}`);
  const node = new GrapheneNode(
    new HttpClient(new ProviderGate(new URL(url).hostname, DEFAULT_GATE_POLICY), {
      fetch: recorder.fetch,
      detectRateLimit: isJsonRpcRateLimit,
    }),
    url,
  );
  const history = new GrapheneHistory({
    id: `${chain.family}-history`,
    chain,
    nodes: [node],
    pageSize: PAGE,
    pagesPerStep: PAGES_PER_STEP,
  });
  const wallet = walletAddress(chain.family, HISTORY_ACCOUNTS[chain.family]);
  const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
  const first = await history.syncStep({ wallet, chain: chain.chainId, known });
  const second = await history.syncStep({ wallet, chain: chain.chainId, known, state: first.state });
  states[chain.family] = first.state;
  console.warn(`${chain.family}: ${String(first.transactions.length)} + ${String(second.transactions.length)} tx`);
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'graphene-history.json'),
  `${preciseJson({ pageSize: PAGE, pagesPerStep: PAGES_PER_STEP, states, exchanges: recorder.exchanges.map(trimHistoryExchange) }, 2)}\n`,
);
console.warn('saved fixtures/graphene-history.json');
