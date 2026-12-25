/**
 * Records the fixture of the live look at a wallet (ADR 0052), calling dRPC ONCE.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:live` (key from the root .env).
 * Only a public, well-known address is used: never the user's wallets. The key becomes `test-key`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { recordingFetch } from '@defigents/providers/testing';
import { drpcUrl, EvmLiveHoldings } from '../src/index.ts';
import { LIVE_CASE } from '../src/live-holdings-case.ts';

const key = process.env.DRPC_API_KEY;
if (!key) throw new Error('DRPC_API_KEY missing from the .env file');

const recorder = recordingFetch([key]);
const reader = new EvmLiveHoldings({
  id: 'drpc-live',
  http: new HttpClient(new ProviderGate('drpc', DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
  }),
  url: drpcUrl(key),
});
for (const [asset, raw] of await reader.liveHoldings(LIVE_CASE)) console.warn(`${asset}: ${String(raw)}`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'drpc-live.json'), `${JSON.stringify(recorder.exchanges, null, 2)}\n`);
console.warn('saved fixtures/drpc-live.json');
