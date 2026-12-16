/**
 * Records the fixtures of the calls (Agents 3-8), calling Helius RPC ONCE per case.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:calls` (key from the root .env).
 * Only public, well-known addresses: nothing is signed or sent, the calls are only simulated.
 * The key becomes `test-key`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { heliusRpcUrl, SolanaTransfers } from '../src/index.ts';
import { SOLANA_CALL_CASES } from '../src/transfer-cases.ts';

const key = process.env.HELIUS_API_KEY;
if (!key) throw new Error('HELIUS_API_KEY missing from the .env file');
const url = heliusRpcUrl(key);

const fixtures: Record<string, RecordedExchange[]> = {};
for (const [name, draft] of Object.entries(SOLANA_CALL_CASES)) {
  const recorder = recordingFetch([key, encodeURIComponent(key)]);
  const http = new HttpClient(new ProviderGate('helius', { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 }), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });
  const calls = new SolanaTransfers({ id: 'helius-rpc', http, url });
  try {
    const prepared = await calls.prepareCall(draft);
    console.warn(`${name}: fee ${String(prepared.fee)}, ${String(prepared.transaction.length)} base64 chars`);
  } catch (error) {
    console.warn(`${name}: ${error instanceof Error ? error.message : 'error'}`);
  }
  fixtures[name] = recorder.exchanges;
}

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'helius-calls.json'), `${preciseJson(fixtures, 2)}\n`);
console.warn('saved fixtures/helius-calls.json');
