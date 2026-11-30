/**
 * Records the fixtures of the contract tests from the public Steem and Hive nodes (no key needed).
 * Run manually: `pnpm --filter @defigents/graphene record-fixtures`.
 * Only public, well-known accounts are used (the chains' own foundation accounts), never the user's.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { GrapheneActivity, GrapheneBalances, GrapheneNode, HIVE, STEEM, type GrapheneChain } from '../src/index.ts';
import { PUBLIC_ACCOUNTS } from '../src/test-accounts.ts';
import { trimExchange } from './trim.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

async function record(chain: GrapheneChain): Promise<void> {
  const recorder = recordingFetch([]);
  const nodes = chain.publicNodes.map(
    (url) =>
      new GrapheneNode(
        new HttpClient(new ProviderGate(new URL(url).hostname, DEFAULT_GATE_POLICY), {
          fetch: recorder.fetch,
          detectRateLimit: isJsonRpcRateLimit,
        }),
        url,
      ),
  );
  const wallet = walletAddress(chain.family, PUBLIC_ACCOUNTS[chain.family]);
  const options = { id: `${chain.family}-nodes`, chain, nodes };
  const report = await new GrapheneBalances(options).getBalances({ wallet, chains: [chain.chainId] });
  const activity = await new GrapheneActivity(options).getActivity({ wallet, chains: [chain.chainId] });
  console.warn(
    `${chain.family}: saldi ${report.balances.length}, fallite ${report.failed.map((f) => f.reason).join('; ')}, attiva ${activity.active.length}`,
  );
  save(`${chain.family}-nodes.json`, recorder.exchanges.map(trimExchange));
}

await record(STEEM);
await record(HIVE);
