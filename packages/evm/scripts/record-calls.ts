/**
 * Records the fixtures of the calls (Agents 3-8), calling dRPC ONCE per case.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:calls` (key from the root .env).
 * Only public, well-known addresses: nothing is signed or sent, the calls are only simulated.
 * The key becomes `test-key`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { drpcUrl, EvmTransfers } from '../src/index.ts';
import { ALLOWANCE_CASE, CALL_CASES } from '../src/transfer-cases.ts';

const key = process.env.DRPC_API_KEY;
if (!key) throw new Error('DRPC_API_KEY missing from the .env file');

function adapter(): { calls: EvmTransfers; exchanges: RecordedExchange[] } {
  const recorder = recordingFetch([key ?? '']);
  const http = new HttpClient(new ProviderGate('drpc', { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 }), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
  });
  return {
    calls: new EvmTransfers({ id: 'drpc', http, url: drpcUrl(key ?? '') }),
    exchanges: recorder.exchanges,
  };
}

const fixtures: Record<string, RecordedExchange[]> = {};
for (const [name, draft] of Object.entries(CALL_CASES)) {
  const { calls, exchanges } = adapter();
  try {
    const prepared = await calls.prepareCall(draft);
    console.warn(`${name}: fee ${String(prepared.fee)}, max ${String(prepared.maxFee)}`);
  } catch (error) {
    console.warn(`${name}: ${error instanceof Error ? error.message : 'error'}`);
  }
  fixtures[name] = exchanges;
}
{
  const { calls, exchanges } = adapter();
  const { chain, token, owner, spender } = ALLOWANCE_CASE;
  console.warn(`allowance: ${String(await calls.allowance(chain, token, owner, spender))}`);
  fixtures.allowance = exchanges;
}

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'drpc-calls.json'), `${preciseJson(fixtures, 2)}\n`);
console.warn('saved fixtures/drpc-calls.json');
