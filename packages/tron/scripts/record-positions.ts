/**
 * Records the staking fixture from TronGrid, ONCE: the position of a large public staker. The
 * account keeps only the staking fields, the list of Super Representatives only those voted for.
 * Run manually: `pnpm --filter @defigents/tron record-fixtures:positions`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TRON_MAINNET, TRONGRID_GATE, TronGridPositions } from '../src/index.ts';
import { STAKER } from '../src/test-wallets.ts';

type Json = Record<string, unknown>;
const STAKING_FIELDS = ['balance', 'frozenV2', 'unfrozenV2', 'votes', 'frozen', 'account_resource'];

const rawKey = process.env.TRONGRID_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const http = new HttpClient(new ProviderGate('trongrid', { ...DEFAULT_GATE_POLICY, ...TRONGRID_GATE }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const wallet = walletAddress('tron', STAKER);
const report = await new TronGridPositions({ apiKey, http }).getPositions({ wallet, chains: [TRON_MAINNET] });
console.warn(`positions ${String(report.positions.length)}, failed ${report.failed.map((f) => f.reason).join('; ')}`);

const voted = new Set<string>();
const slim = (exchange: RecordedExchange): RecordedExchange => {
  const body = exchange.response.body as Json;
  if (exchange.request.url.includes('/v1/accounts/') && Array.isArray(body.data)) {
    const account = body.data[0] as Json;
    for (const v of (account.votes as { vote_address: string }[] | undefined) ?? []) voted.add(v.vote_address);
    const kept = Object.fromEntries(STAKING_FIELDS.filter((k) => k in account).map((k) => [k, account[k]]));
    return { ...exchange, response: { ...exchange.response, body: { ...body, data: [kept] } } };
  }
  if (exchange.request.url.includes('listwitnesses') && Array.isArray(body.witnesses)) {
    const witnesses = (body.witnesses as { address: string; url?: string }[])
      .filter((w) => voted.has(w.address))
      .map((w) => ({ address: w.address, url: w.url }));
    return { ...exchange, response: { ...exchange.response, body: { witnesses } } };
  }
  return exchange;
};
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'trongrid-staker.json'), `${preciseJson(recorder.exchanges.map(slim), 2)}\n`);
console.warn('saved fixtures/trongrid-staker.json');
