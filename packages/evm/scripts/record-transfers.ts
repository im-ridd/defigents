/**
 * Records the fixtures of the transfer adapter (Agents 2), calling Alchemy ONCE.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:transfers` (key from the root .env).
 * Only public, well-known addresses: nothing is signed or sent, the transfers are only estimated.
 * Each case is recorded on its own (the latest block differs between them). The key becomes `test-key`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { alchemyRpcUrl, EvmTransfers } from '../src/index.ts';
import { TRANSFER_CASES } from '../src/transfer-cases.ts';

const key = process.env.ALCHEMY_API_KEY;
if (!key) throw new Error('ALCHEMY_API_KEY missing from the .env file');

function adapter(): { transfers: EvmTransfers; exchanges: RecordedExchange[] } {
  const recorder = recordingFetch([key ?? '']);
  const http = new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
  });
  return {
    transfers: new EvmTransfers({ id: 'alchemy-rpc', http, url: alchemyRpcUrl(key ?? '') }),
    exchanges: recorder.exchanges,
  };
}

const fixtures: Record<string, RecordedExchange[]> = {};
for (const [name, draft] of Object.entries(TRANSFER_CASES)) {
  const { transfers, exchanges } = adapter();
  try {
    const prepared = await transfers.prepare(draft);
    console.warn(`${name}: amount ${String(prepared.amount)}, fee ${String(prepared.fee)}`);
  } catch (error) {
    console.warn(`${name}: ${error instanceof Error ? error.message : 'error'}`);
  }
  fixtures[name] = exchanges;
}

// A transaction of the latest Arbitrum block, to read its status.
const block = fixtures.coin?.find((e) => JSON.stringify(e.request.body).includes('eth_getBlockByNumber'));
const hash = (block?.response.body as { result?: { transactions?: string[] } }).result?.transactions?.[0];
if (hash) {
  const { transfers, exchanges } = adapter();
  console.warn(`status of ${hash}: ${await transfers.status(evmChainId(42161), hash, new Date())}`);
  fixtures.status = exchanges;
}

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'alchemy-transfers.json'), `${preciseJson(fixtures, 2)}\n`);
console.warn('saved fixtures/alchemy-transfers.json');
