/**
 * Records the history fixtures of Etherscan (Arbitrum) and Blockscout (Gnosis), ONCE: two steps of
 * ExplorerHistory with small pages on vitalik.eth (public, busy). Needs ETHERSCAN_API_KEY and
 * BLOCKSCOUT_API_KEY in .env; each key becomes `test-key` before anything is written.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:explorers`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { blockscoutApi, etherscanApi, ExplorerHistory, findEvmChain } from '../src/index.ts';
import { sameHead } from './same-head.ts';

const VITALIK = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';

/**
 * Without the calldata (`input`) Blockscout adds to each row: the adapter never reads it, and on
 * token rows of contract calls it weighs tens of kilobytes each.
 */
function withoutCalldata(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { result?: unknown } | null;
  if (!body || !Array.isArray(body.result)) return exchange;
  const result = (body.result as Record<string, unknown>[]).map((row) => {
    const copy = { ...row };
    delete copy.input;
    return copy;
  });
  return { ...exchange, response: { ...exchange.response, body: { ...body, result } } };
}

interface Target {
  readonly file: string;
  readonly id: string;
  readonly service: string;
  readonly chainId: number;
  readonly keyName: string;
  readonly url: (chainId: number) => string;
  readonly dialect: 'etherscan' | 'blockscout';
  readonly settleBlocks: number;
}

const TARGETS: readonly Target[] = [
  {
    file: 'etherscan-history.json',
    id: 'etherscan-history',
    service: 'etherscan',
    chainId: 42161,
    keyName: 'ETHERSCAN_API_KEY',
    url: etherscanApi,
    dialect: 'etherscan',
    settleBlocks: 0,
  },
  {
    file: 'blockscout-history.json',
    id: 'blockscout-history',
    service: 'blockscout',
    chainId: 100,
    keyName: 'BLOCKSCOUT_API_KEY',
    url: blockscoutApi,
    dialect: 'blockscout',
    settleBlocks: 2400,
  },
];

async function record(target: Target): Promise<void> {
  const key = process.env[target.keyName]?.trim();
  if (!key) throw new Error(`${target.keyName} missing`);
  const chain = findEvmChain(evmChainId(target.chainId));
  if (!chain) throw new Error(`chain ${String(target.chainId)} missing from the catalog`);
  const recorder = recordingFetch([key]);
  const history = new ExplorerHistory({
    id: target.id,
    http: new HttpClient(new ProviderGate(target.service, { ...DEFAULT_GATE_POLICY, minIntervalMs: 600 }), {
      fetch: sameHead(recorder.fetch),
    }),
    baseUrl: target.url(target.chainId),
    apiKey: key,
    chain,
    internalByAddress: true,
    dialect: target.dialect,
    settleBlocks: target.settleBlocks,
    pageSize: 5,
    backfillWindows: 1,
  });
  const wallet = walletAddress('eip155', VITALIK);
  const known = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
  const first = await history.syncStep({ wallet, chain: chain.chainId, known });
  const second = await history.syncStep({ wallet, chain: chain.chainId, known, state: first.state });
  console.warn(`${target.id}: ${String(first.transactions.length)} + ${String(second.transactions.length)} tx`);
  const exchanges = recorder.exchanges.map(withoutCalldata);
  const text = preciseJson({ states: { first: first.state }, exchanges }, 2).replaceAll(key, 'test-key');
  if (text.includes(key)) throw new Error('key left in the fixture');
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, target.file), `${text}\n`);
  console.warn(`saved fixtures/${target.file}`);
}

for (const target of TARGETS) await record(target);
