/**
 * Records the ENS fixtures of the name tests, calling Alchemy ONCE.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures:names` (key from the root .env).
 * Only public, well-known names; the key becomes `test-key` before anything is written.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { recordingFetch } from '@defigents/providers/testing';
import { alchemyRpcUrl, EnsResolver, evmChainByEvmId } from '../src/index.ts';
import { ENS_TEST_NAMES } from '../src/test-names.ts';

const key = process.env.ALCHEMY_API_KEY;
if (!key) throw new Error('ALCHEMY_API_KEY missing in .env');
const ethereum = evmChainByEvmId(1);
const url = ethereum ? alchemyRpcUrl(key)(ethereum) : undefined;
if (!url) throw new Error('no Ethereum RPC URL');

const recorder = recordingFetch([key]);
const resolver = new EnsResolver({
  id: 'alchemy-rpc',
  http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    detectRateLimit: isJsonRpcRateLimit,
  }),
  url,
});
for (const name of [ENS_TEST_NAMES.known, ENS_TEST_NAMES.unknown]) {
  console.warn(`${name}: ${(await resolver.resolve(name)) ?? 'not found'}`);
}
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'alchemy-ens.json'), `${JSON.stringify(recorder.exchanges, null, 2)}\n`);
console.warn('saved fixtures/alchemy-ens.json');
