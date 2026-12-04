/**
 * Records the staking-rate fixture from the public Solana RPC, ONCE: inflation, supply and the
 * stake of every validator (only `activatedStake` kept). No key needed.
 * Run manually: `pnpm --filter @defigents/solana record-fixtures:staking`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOLANA_PUBLIC_RPC, SolanaStakingYields } from '../src/index.ts';

type Json = Record<string, unknown>;
const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('solana-public', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const pools = await new SolanaStakingYields({
  http,
  url: SOLANA_PUBLIC_RPC,
  nativePrice: () => Promise.resolve(decimal('70')),
}).getPools();
console.warn(`apr ${pools[0]?.apy ?? 'none'}`);

const slimVotes = (list: unknown): unknown =>
  Array.isArray(list) ? list.map((v: Json) => ({ activatedStake: v.activatedStake })) : list;
const slim = (exchange: RecordedExchange): RecordedExchange => {
  const body = exchange.response.body as Json;
  const result = body.result as Json | undefined;
  if (result && Array.isArray(result.current)) {
    const kept = { current: slimVotes(result.current), delinquent: slimVotes(result.delinquent) };
    return { ...exchange, response: { ...exchange.response, body: { ...body, result: kept } } };
  }
  return exchange;
};
writeFileSync(
  resolve(import.meta.dirname, '../fixtures/solana-staking.json'),
  `${preciseJson(recorder.exchanges.map(slim), 2)}\n`,
);
