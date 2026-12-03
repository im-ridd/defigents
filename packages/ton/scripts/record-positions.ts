/**
 * Records the staking fixture from TonAPI, ONCE: the nominator pools of a public nominator. The
 * pool list keeps only the pools it is in, plus one liquid pool. Uses TONAPI_API_KEY when present.
 * Run manually: `pnpm --filter @defigents/ton record-fixtures:positions`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TON_MAINNET, TonPositions, TonStaking } from '../src/index.ts';
import { NOMINATOR } from '../src/test-wallets.ts';

const rawKey = process.env.TONAPI_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const http = new HttpClient(new ProviderGate('tonapi', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const wallet = walletAddress('ton', NOMINATOR);
const report = await new TonPositions(new TonStaking({ apiKey, http })).getPositions({ wallet, chains: [TON_MAINNET] });
console.warn(`positions ${String(report.positions.length)}, failed ${report.failed.map((f) => f.reason).join('; ')}`);

const mine = new Set<string>();
const slim = (exchange: RecordedExchange): RecordedExchange => {
  const body = exchange.response.body as {
    pools?: { pool?: string; address?: string; liquid_jetton_master?: string }[];
  };
  if (exchange.request.url.includes('/nominator/')) for (const p of body.pools ?? []) if (p.pool) mine.add(p.pool);
  if (!exchange.request.url.endsWith('/v2/staking/pools')) return exchange;
  const liquid = (body.pools ?? []).find((p) => p.liquid_jetton_master);
  const pools = (body.pools ?? []).filter((p) => mine.has(p.address ?? '') || p === liquid);
  return { ...exchange, response: { ...exchange.response, body: { pools } } };
};
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'tonapi-nominator.json'), `${preciseJson(recorder.exchanges.map(slim), 2)}\n`);
console.warn('saved fixtures/tonapi-nominator.json');
