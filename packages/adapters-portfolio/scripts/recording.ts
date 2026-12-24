/** What the scripts that record the Solana fixtures share (ADR 0046). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import type { RecordedExchange } from '@defigents/providers/testing';

/** The wallet of the fixtures, whoever they come from: an address of Solana's documentation. */
export const SHOWN = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';

export type Json = Record<string, unknown>;

/** Only some fields of an answer, the ones an adapter reads. */
export const pick = (o: Json, keys: readonly string[]): Json => Object.fromEntries(keys.map((k) => [k, o[k]]));

export const client = (service: string, fetchFn: FetchFn, minIntervalMs: number): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs }), { fetch: fetchFn });

/** The public node: slower than the others, and exact on numbers beyond 2^53. */
export const nodeClient = (fetchFn: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate('solana', { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
    fetch: fetchFn,
    detectRateLimit: isJsonRpcRateLimit,
    preciseIntegers: true,
  });

export function save(file: string, exchanges: readonly RecordedExchange[]): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${JSON.stringify(exchanges, null, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}
