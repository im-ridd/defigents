import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeSwapFeeHolderContract,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HELD_FEE_ACCOUNTS } from './held-fee-accounts.ts';
import { NEAR_RPC, NearIntentsFees } from './near-intents-fees.ts';
import { RelayFees } from './relay-fees.ts';

const recorded = (service: string): RecordedExchange[] => {
  const path = resolve(import.meta.dirname, `../fixtures/${service}-held-fees.json`);
  return (parsePreciseJson(readFileSync(path, 'utf8')) as { exchanges: RecordedExchange[] }).exchanges;
};
const http = (service: string, fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), { fetch });
const near = (fetch: FetchFn): NearIntentsFees =>
  new NearIntentsFees({ http: http('near-intents', fetch), rpc: http('near-rpc', fetch) });
const relay = (fetch: FetchFn): RelayFees => new RelayFees({ http: http('relay', fetch) });
const { empty } = HELD_FEE_ACCOUNTS;

describeSwapFeeHolderContract('Relay', {
  create: relay,
  fetch: replayFetch(recorded('relay')),
  account: HELD_FEE_ACCOUNTS.relay,
  empty,
  expected: [{ symbol: 'HYPE', decimals: 18, units: 45_815_247_262_800_101n }],
});
describeSwapFeeHolderContract('NEAR Intents', {
  create: near,
  fetch: replayFetch(recorded('near-intents')),
  account: HELD_FEE_ACCOUNTS.nearIntents,
  empty,
  expected: [{ symbol: 'SOL', decimals: 9, units: 3_420_201n }],
});

describe('what NEAR Intents holds', () => {
  /** A node that answers each view with the JSON given, and the public list of the tokens. */
  const node =
    (owned: readonly string[], amounts: unknown): FetchFn =>
    (url, init) => {
      if (url !== NEAR_RPC) {
        const token = { blockchain: 'near', decimals: 24, contractAddress: 'wrap.near' };
        return constantFetch(200, [{ ...token, assetId: 'nep141:wrap.near', symbol: 'wNEAR' }])(url, init);
      }
      const { params } = JSON.parse(init.body as string) as { params: { method_name: string } };
      const told = params.method_name === 'mt_tokens_for_owner' ? owned.map((id) => ({ token_id: id })) : amounts;
      const result = [...Buffer.from(JSON.stringify(told))];
      return constantFetch(200, { jsonrpc: '2.0', id: 1, result: { result } })(url, init);
    };

  it('leaves out what its list does not have: anybody can send a token with any name', async () => {
    expect(await near(node(['nep141:gift.near', 'nep141:wrap.near'], ['7'])).held(empty)).toEqual([
      { symbol: 'NEAR', decimals: 24, units: 7n },
    ]);
    expect(await near(node(['nep141:gift.near'], ['7'])).held(empty)).toEqual([]);
    expect(await near(node(['nep141:wrap.near'], ['0'])).held(empty)).toEqual([]);
  });

  it('is not guessed from an answer that does not fit the question', async () => {
    for (const amounts of [[], ['1', '2'], ['-1'], { no: 'list' }]) {
      const reading = near(node(['nep141:wrap.near'], amounts)).held(empty);
      await expect(reading).rejects.toMatchObject({ kind: 'invalid-response' });
    }
    const text = constantFetch(200, { jsonrpc: '2.0', id: 1, result: { result: [123] } });
    await expect(near(text).held(empty)).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});
