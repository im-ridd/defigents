/**
 * Records the account-directory fixtures from the first public Steem and Hive node (no key), ONCE.
 * Run manually: `pnpm --filter @defigents/graphene record-fixtures:names`. Only public, well-known accounts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { GrapheneDirectory, GrapheneNode, HIVE, STEEM } from '../src/index.ts';
import { MISSING_ACCOUNT, PUBLIC_ACCOUNTS } from '../src/test-accounts.ts';
import { trimExchange } from './trim.ts';

const recorder = recordingFetch([]);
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
  const directory = new GrapheneDirectory({ id: `${chain.family}-nodes`, chain, nodes: [node] });
  for (const name of [PUBLIC_ACCOUNTS[chain.family], MISSING_ACCOUNT]) {
    console.warn(`${chain.family} ${name}: ${String(await directory.exists(name))}`);
  }
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'graphene-directory.json'), `${preciseJson(recorder.exchanges.map(trimExchange), 2)}\n`);
console.warn('saved fixtures/graphene-directory.json');
