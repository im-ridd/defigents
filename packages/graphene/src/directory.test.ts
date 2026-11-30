import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { GrapheneNode } from './accounts.ts';
import { HIVE, STEEM, type GrapheneChain } from './chains.ts';
import { GrapheneDirectory } from './directory.ts';
import { MISSING_ACCOUNT, PUBLIC_ACCOUNTS } from './test-accounts.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/graphene-directory.json'), 'utf8'),
) as RecordedExchange[];

function node(url: string, fetch: FetchFn): GrapheneNode {
  return new GrapheneNode(
    new HttpClient(new ProviderGate(new URL(url).hostname, DEFAULT_GATE_POLICY), {
      fetch,
      detectRateLimit: isJsonRpcRateLimit,
    }),
    url,
  );
}

function directory(chain: GrapheneChain, urls: readonly string[], fetch: FetchFn): GrapheneDirectory {
  return new GrapheneDirectory({ id: `${chain.family}-nodes`, chain, nodes: urls.map((url) => node(url, fetch)) });
}

const DOWN = 'https://down.example.org';
const downOrRecorded: FetchFn = (url, init) =>
  url.startsWith(DOWN) ? constantFetch(503, {})(url, init) : replayFetch(recorded)(url, init);

for (const chain of [STEEM, HIVE]) {
  const first = chain.publicNodes[0] ?? '';

  describe(`GrapheneDirectory on ${chain.family} (recorded)`, () => {
    it('knows existing accounts and missing ones', async () => {
      const lookup = directory(chain, [first], replayFetch(recorded));
      expect(lookup.namespace).toBe(chain.family);
      expect(await lookup.exists(PUBLIC_ACCOUNTS[chain.family])).toBe(true);
      expect(await lookup.exists(MISSING_ACCOUNT)).toBe(false);
    });

    it('asks the next node when one fails, and fails when all do', async () => {
      expect(await directory(chain, [DOWN, first], downOrRecorded).exists(PUBLIC_ACCOUNTS[chain.family])).toBe(true);
      await expect(directory(chain, [DOWN], downOrRecorded).exists(MISSING_ACCOUNT)).rejects.toThrow();
    });
  });
}
