/**
 * Records the fixtures of the transfer adapter (Agents 2), calling Helius RPC ONCE.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:transfers` (key from the root .env).
 * Only public, well-known addresses: nothing is signed or sent, the transfers are only simulated.
 * Each case is recorded on its own (blockhashes differ). The key becomes `test-key`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, jsonRpc, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { heliusRpcUrl, SOLANA_MAINNET, SolanaTransfers } from '../src/index.ts';
import { SOLANA_TRANSFER_CASES } from '../src/transfer-cases.ts';
import { PUBLIC_SOLANA_WALLET } from '../src/test-wallet.ts';

const key = process.env.HELIUS_API_KEY;
if (!key) throw new Error('HELIUS_API_KEY missing from the .env file');
const url = heliusRpcUrl(key);

function client(fetch: (url: string, init: RequestInit) => Promise<Response>): HttpClient {
  return new HttpClient(new ProviderGate('helius', DEFAULT_GATE_POLICY), {
    fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });
}

function adapter(): { transfers: SolanaTransfers; exchanges: RecordedExchange[] } {
  const recorder = recordingFetch([key ?? '', encodeURIComponent(key ?? '')]);
  return {
    transfers: new SolanaTransfers({ id: 'helius-rpc', http: client(recorder.fetch), url }),
    exchanges: recorder.exchanges,
  };
}

const fixtures: Record<string, RecordedExchange[]> = {};
for (const [name, draft] of Object.entries(SOLANA_TRANSFER_CASES)) {
  const { transfers, exchanges } = adapter();
  try {
    const prepared = await transfers.prepare(draft);
    console.warn(`${name}: amount ${String(prepared.amount)}, fee ${String(prepared.fee)}`);
  } catch (error) {
    console.warn(`${name}: ${error instanceof Error ? error.message : 'error'}`);
  }
  fixtures[name] = exchanges;
}

// A recent transaction of the public wallet, to read its status (this lookup is not recorded).
const recent = (await jsonRpc(client(fetch), url, 'getSignaturesForAddress', [PUBLIC_SOLANA_WALLET, { limit: 1 }])) as {
  signature: string;
}[];
const signature = recent[0]?.signature;
if (signature) {
  const { transfers, exchanges } = adapter();
  console.warn(`status: ${await transfers.status(SOLANA_MAINNET, signature, new Date())}`);
  fixtures.status = exchanges;
}

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'helius-transfers.json'), `${preciseJson(fixtures, 2)}\n`);
console.warn('saved fixtures/helius-transfers.json');
