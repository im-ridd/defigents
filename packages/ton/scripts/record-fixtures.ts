/**
 * Records the fixtures of the contract tests from TonAPI, ONCE (works without a key; uses
 * TONAPI_API_KEY from the root .env when present).
 * Run manually: `pnpm --filter @defigents/ton record-fixtures`. Only a public, well-known wallet is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TON_MAINNET, TonApiActivity, TonApiBalances } from '../src/index.ts';
import { RECORDED_JETTONS, TON_FOUNDATION } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

type Json = Record<string, unknown>;

function cut(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Json;
  if (!Array.isArray(body.balances)) return exchange;
  const balances = body.balances.slice(0, RECORDED_JETTONS).map((b: Json) => {
    // Descriptions are long and unused.
    const jetton = { ...(b.jetton as Json) };
    delete jetton.description;
    return { ...b, jetton };
  });
  return { ...exchange, response: { ...exchange.response, body: { ...body, balances } } };
}

const rawKey = process.env.TONAPI_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const http = new HttpClient(new ProviderGate('tonapi', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const wallet = walletAddress('ton', TON_FOUNDATION);
const report = await new TonApiBalances({ apiKey, http }).getBalances({ wallet, chains: [TON_MAINNET] });
const activity = await new TonApiActivity({ apiKey, http }).getActivity({ wallet, chains: [TON_MAINNET] });
console.warn(
  `ton: saldi ${report.balances.length}, fallite ${report.failed.map((f) => f.reason).join('; ')}, attiva ${activity.active.length}`,
);
save('tonapi-foundation.json', recorder.exchanges.map(cut));
