/**
 * Records the fixtures of the contract tests from TronGrid, ONCE (works without a key; uses
 * TRONGRID_API_KEY from the root .env when present).
 * Run manually: `pnpm --filter @defigents/tron record-fixtures`.
 * Only the public Tron "black hole" address is used, never the user's wallets. Its list of
 * (mostly spam) TRC-20 tokens is cut to keep the fixture small.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { TRON_MAINNET, TRONGRID_GATE, TronGridActivity, TronGridBalances } from '../src/index.ts';
import { BLACK_HOLE, RECORDED_TOKENS } from '../src/test-wallets.ts';

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

type Json = Record<string, unknown>;

function cut(exchange: RecordedExchange): RecordedExchange {
  if (!exchange.request.url.includes('/v1/accounts/')) return exchange;
  const body = exchange.response.body as Json;
  const account = Array.isArray(body.data) ? (body.data[0] as Json | undefined) : undefined;
  if (!account) return exchange;
  const trc20 = (account.trc20 as unknown[] | undefined)?.slice(0, RECORDED_TOKENS);
  return { ...exchange, response: { ...exchange.response, body: { ...body, data: [{ ...account, trc20 }] } } };
}

const rawKey = process.env.TRONGRID_API_KEY?.trim();
const apiKey = rawKey === undefined || rawKey === '' ? undefined : rawKey;
const recorder = recordingFetch(apiKey ? [apiKey] : []);
const http = new HttpClient(new ProviderGate('trongrid', { ...DEFAULT_GATE_POLICY, ...TRONGRID_GATE }), {
  fetch: recorder.fetch,
  preciseIntegers: true,
});
const wallet = walletAddress('tron', BLACK_HOLE);
const report = await new TronGridBalances({ apiKey, http }).getBalances({ wallet, chains: [TRON_MAINNET] });
const activity = await new TronGridActivity({ apiKey, http }).getActivity({ wallet, chains: [TRON_MAINNET] });
console.warn(
  `tron: saldi ${report.balances.length}, fallite ${report.failed.map((f) => f.reason).join('; ')}, attiva ${activity.active.length}`,
);
// Keep the account answer and only the decimals calls of the tokens left after the cut.
const kept = new Set<string>();
const exchanges = recorder.exchanges.map(cut).filter((e) => {
  if (!e.request.url.includes('triggerconstantcontract')) return true;
  const contract = (e.request.body as { contract_address: string }).contract_address;
  if (kept.size >= RECORDED_TOKENS || kept.has(contract)) return false;
  kept.add(contract);
  return true;
});
save('trongrid-black-hole.json', exchanges);
