import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { TON_TEST_NAMES } from './test-wallets.ts';
import { TonDnsResolver } from './tonapi.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/tonapi-dns.json'), 'utf8'),
) as RecordedExchange[];

const resolver = (fetch: FetchFn): TonDnsResolver =>
  new TonDnsResolver({
    http: new HttpClient(new ProviderGate('tonapi', DEFAULT_GATE_POLICY), { fetch, preciseIntegers: true }),
  });

describe('TonDnsResolver (recorded on TonAPI)', () => {
  it('resolves a registered name to its wallet, in raw form', async () => {
    expect(await resolver(replayFetch(recorded)).resolve(TON_TEST_NAMES.known)).toMatch(/^0:[0-9a-f]{64}$/);
  });

  it('a name nobody registered (HTTP 404) resolves to nothing', async () => {
    expect(await resolver(replayFetch(recorded)).resolve(TON_TEST_NAMES.unknown)).toBeUndefined();
  });

  it('handles .ton and .t.me names only; outages are errors', async () => {
    const dns = resolver(constantFetch(503, {}));
    expect(dns.supportsName('foundation.ton')).toBe(true);
    expect(dns.supportsName('durov.t.me')).toBe(true);
    expect(dns.supportsName('vitalik.eth')).toBe(false);
    await expect(dns.resolve(TON_TEST_NAMES.known)).rejects.toThrow();
  });
});
