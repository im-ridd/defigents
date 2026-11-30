/**
 * Records the SNS fixtures of the name tests from the public Solana RPC (no key), ONCE.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:names`. Only public, well-known names.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { SnsResolver, SOLANA_PUBLIC_RPC } from '../src/index.ts';
import { SNS_TEST_NAMES } from '../src/test-wallet.ts';

const recorder = recordingFetch([]);
const resolver = new SnsResolver({
  id: 'solana-rpc',
  http: new HttpClient(new ProviderGate('solana-public', DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  }),
  url: SOLANA_PUBLIC_RPC,
});
for (const name of [SNS_TEST_NAMES.known, SNS_TEST_NAMES.unknown]) {
  console.warn(`${name}: ${(await resolver.resolve(name)) ?? 'not found'}`);
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'solana-sns.json'), `${preciseJson(recorder.exchanges, 2)}\n`);
console.warn('saved fixtures/solana-sns.json');
