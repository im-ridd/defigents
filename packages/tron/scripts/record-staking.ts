/**
 * Records the staking-rate fixture from TronGrid, ONCE: the chain parameters (only the block and
 * voting rewards kept) and the votes of every Super Representative (only the vote counts kept).
 * Run manually: `pnpm --filter @defigents/tron record-fixtures:staking`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TRONGRID_GATE, TronStakingYields } from '../src/index.ts';

type Json = Record<string, unknown>;
const rawKey = process.env.TRONGRID_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const http = new HttpClient(new ProviderGate('trongrid', { ...DEFAULT_GATE_POLICY, ...TRONGRID_GATE }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const pools = await new TronStakingYields({
  apiKey,
  http,
  nativePrice: () => Promise.resolve(decimal('0.3')),
}).getPools();
console.warn(`apr ${pools[0]?.apy ?? 'none'}`);

const slim = (exchange: RecordedExchange): RecordedExchange => {
  const body = exchange.response.body as Json;
  if (Array.isArray(body.chainParameter)) {
    const kept = (body.chainParameter as { key: string }[]).filter((p) => p.key.includes('PayPerBlock'));
    return { ...exchange, response: { ...exchange.response, body: { chainParameter: kept } } };
  }
  if (Array.isArray(body.witnesses)) {
    const witnesses = (body.witnesses as { voteCount?: number }[]).map((w) => ({ voteCount: w.voteCount ?? 0 }));
    return { ...exchange, response: { ...exchange.response, body: { witnesses } } };
  }
  return exchange;
};
writeFileSync(
  resolve(import.meta.dirname, '../fixtures/trongrid-staking.json'),
  `${preciseJson(recorder.exchanges.map(slim), 2)}\n`,
);
