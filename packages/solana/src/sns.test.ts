import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { SOLANA_PUBLIC_RPC } from './chain.ts';
import { SnsResolver, snsDomainAccount } from './sns.ts';
import { SNS_TEST_NAMES } from './test-wallet.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/solana-sns.json'), 'utf8'),
) as RecordedExchange[];

const resolver = (fetch: FetchFn): SnsResolver =>
  new SnsResolver({
    id: 'solana-rpc',
    http: new HttpClient(new ProviderGate('solana-public', DEFAULT_GATE_POLICY), {
      fetch,
      detectRateLimit: isJsonRpcRateLimit,
      preciseIntegers: true,
    }),
    url: SOLANA_PUBLIC_RPC,
  });

describe('SnsResolver (recorded on Solana mainnet)', () => {
  it('derives the account of a .sol domain like the SNS SDK', () => {
    // The domain account of bonfida.sol, as published by Bonfida.
    expect(snsDomainAccount('bonfida')).toBe('Crf8hzfthWGbGbLTVCiqRqV5MVnbpHB1L9KQMd6gsinb');
  });

  it('resolves a registered domain to its owner', async () => {
    const owner = await resolver(replayFetch(recorded)).resolve(SNS_TEST_NAMES.known);
    expect(owner).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  });

  it('a domain nobody registered resolves to nothing', async () => {
    expect(await resolver(replayFetch(recorded)).resolve(SNS_TEST_NAMES.unknown)).toBeUndefined();
  });

  it('handles only one-level .sol names', () => {
    const sns = resolver(constantFetch(500, {}));
    expect(sns.supportsName('Bonfida.sol')).toBe(true);
    expect(sns.supportsName('sub.bonfida.sol')).toBe(false);
    expect(sns.supportsName('vitalik.eth')).toBe(false);
  });
});
