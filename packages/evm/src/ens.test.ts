import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { EnsResolver } from './ens.ts';
import { ENS_TEST_NAMES } from './test-names.ts';

const RPC_URL = 'https://eth-mainnet.g.alchemy.com/v2/test-key';
const recorded = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/alchemy-ens.json'), 'utf8'),
) as RecordedExchange[];

const resolver = (fetch: FetchFn): EnsResolver =>
  new EnsResolver({
    id: 'alchemy-rpc',
    http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
      fetch,
      detectRateLimit: isJsonRpcRateLimit,
    }),
    url: RPC_URL,
  });

describe('EnsResolver (recorded on Ethereum mainnet)', () => {
  it('resolves a registered name to its address, lowercase', async () => {
    expect(await resolver(replayFetch(recorded)).resolve(ENS_TEST_NAMES.known)).toBe(ENS_TEST_NAMES.knownAddress);
  });

  it('a name nobody registered resolves to nothing', async () => {
    expect(await resolver(replayFetch(recorded)).resolve(ENS_TEST_NAMES.unknown)).toBeUndefined();
  });

  it('handles only .eth names, and refuses invalid ENS names without a call', async () => {
    const ens = resolver(constantFetch(500, {}));
    expect(ens.supportsName('Vitalik.ETH')).toBe(true);
    expect(ens.supportsName('bonfida.sol')).toBe(false);
    expect(await ens.resolve('bad name with spaces.eth')).toBeUndefined();
  });

  it('a provider outage is an error, not "not found"', async () => {
    await expect(resolver(constantFetch(503, {})).resolve(ENS_TEST_NAMES.known)).rejects.toThrow();
  });
});
