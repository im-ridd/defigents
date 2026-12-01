/**
 * Records the history fixtures, calling Alchemy ONCE: three steps of AlchemyHistory on Ethereum for a
 * public, well-known address, with tiny pages (first step, next step, catch-up from an older head).
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:history` (key from the root .env).
 * The key becomes `test-key` before anything is written.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryStep } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { alchemyRpcUrl, AlchemyHistory, evmChainByEvmId } from '../src/index.ts';
import { HISTORY_FIXTURE } from '../src/test-names.ts';

const key = process.env.ALCHEMY_API_KEY;
if (!key) throw new Error('ALCHEMY_API_KEY missing in .env');
const ethereum = evmChainByEvmId(1);
if (!ethereum) throw new Error('no Ethereum chain');

const recorder = recordingFetch([key]);
/** The chain keeps growing between steps: the first block number is reused, so replays are consistent. */
let pinnedBlock: string | undefined;
const pinnedFetch = async (url: string, init: RequestInit): Promise<Response> => {
  const isBlockNumber = typeof init.body === 'string' && init.body.includes('"eth_blockNumber"');
  if (isBlockNumber && pinnedBlock !== undefined) return new Response(pinnedBlock, { status: 200 });
  const response = await recorder.fetch(url, init);
  if (isBlockNumber) pinnedBlock = await response.clone().text();
  return response;
};
const history = new AlchemyHistory({
  id: 'alchemy-history',
  http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
    fetch: pinnedFetch,
    detectRateLimit: isJsonRpcRateLimit,
  }),
  url: alchemyRpcUrl(key),
  pageSize: HISTORY_FIXTURE.pageSize,
});
const wallet = walletAddress('eip155', HISTORY_FIXTURE.wallet);
const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
const report = (name: string, step: HistoryStep): void => {
  console.warn(`${name}: ${step.transactions.length} tx, complete ${String(step.complete)}`);
};

const first = await history.syncStep({ wallet, chain: ethereum.chainId, known });
report('first', first);
const second = await history.syncStep({ wallet, chain: ethereum.chainId, known, state: first.state });
report('second', second);
// Catch-up: the same progress, as if the last step had happened some blocks ago.
const state = JSON.parse(first.state) as { head: string };
const older = JSON.stringify({
  ...state,
  head: (BigInt(state.head) - BigInt(HISTORY_FIXTURE.catchUpBlocks)).toString(),
});
const catchUp = await history.syncStep({ wallet, chain: ethereum.chainId, known, state: older });
report('catch-up', catchUp);

/** Receipts of airdrops to thousands of addresses are huge: keep only the logs that name the wallet. */
const padded = HISTORY_FIXTURE.wallet.toLowerCase().slice(2).padStart(64, '0');
type Json = Record<string, unknown>;
function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Json;
  const result = body.result as Json | null | undefined;
  // NFT token ids are never read, and long hex values make secret scanners flag the fixture.
  if (result && Array.isArray(result.transfers)) {
    const dropped = new Set(['erc721TokenId', 'tokenId', 'erc1155Metadata']);
    const transfers = (result.transfers as Json[]).map((t) =>
      Object.fromEntries(Object.entries(t).filter(([key]) => !dropped.has(key))),
    );
    return { ...exchange, response: { ...exchange.response, body: { ...body, result: { ...result, transfers } } } };
  }
  // Call data of transactions is never read.
  if (result && typeof result.input === 'string') {
    return { ...exchange, response: { ...exchange.response, body: { ...body, result: { ...result, input: '0x' } } } };
  }
  if (!result || !Array.isArray(result.logs)) return exchange;
  const logs = (result.logs as { topics: string[] }[]).filter((log) =>
    log.topics.some((topic) => topic.toLowerCase().endsWith(padded)),
  );
  return { ...exchange, response: { ...exchange.response, body: { ...body, result: { ...result, logs } } } };
}

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
/**
 * Alchemy page keys are random UUIDs that secret scanners (gitleaks, generic-api-key) take for keys:
 * each one becomes `page-<n>` everywhere (requests, answers, states), so the replay still matches.
 */
function renamePageKeys(text: string): string {
  const keys = new Map<string, string>();
  return text.replaceAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (key) => {
    const name = keys.get(key) ?? `page-${String(keys.size + 1)}`;
    keys.set(key, name);
    return name;
  });
}

writeFileSync(
  resolve(dir, 'alchemy-history.json'),
  `${renamePageKeys(JSON.stringify({ states: { first: first.state, older }, exchanges: recorder.exchanges.map(trim) }, null, 2))}\n`,
);
console.warn('saved fixtures/alchemy-history.json');
