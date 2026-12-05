/**
 * Records the Hyperliquid fixtures from the public API (no key needed), ONCE: account, the last
 * minute of fills and the account curves of an HLP strategy account (a protocol vault, public),
 * then the leaderboard, cut to its first 30 rows (the real file is ~40 MB).
 * Run manually: `pnpm --filter @defigents/hyperliquid record-fixtures`. Only public data is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { traderAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  HYPERLIQUID_WEIGHT_PER_MINUTE,
  HyperliquidAccounts,
  HyperliquidApi,
  HyperliquidLeaderboard,
  WeightBudget,
} from '../src/index.ts';
import { HLP_STRATEGY } from '../src/test-addresses.ts';

const LEADERBOARD_ROWS = 30;

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

const recorder = recordingFetch([]);
const gate = (service: string): ProviderGate =>
  new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 });
const api = new HyperliquidApi({
  info: new HttpClient(gate('hyperliquid'), { fetch: recorder.fetch }),
  stats: new HttpClient(gate('hyperliquid-stats'), { fetch: recorder.fetch, timeoutMs: 120_000 }),
  budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE),
});

const address = traderAddress(HLP_STRATEGY);
const since = new Date(Date.now() - 60_000);
const accounts = new HyperliquidAccounts({ id: 'hyperliquid', api });
const account = await accounts.account(address);
const fills = await accounts.fills(address, since);
const curves = await accounts.curves(address);
console.warn(
  `positions ${account.positions.length}, fills ${fills.fills.length}, all-time points ${curves.allTime.length}`,
);
save('hyperliquid-account.json', { since: since.toISOString(), exchanges: [...recorder.exchanges] });

recorder.exchanges.length = 0;
const entries = await new HyperliquidLeaderboard({ id: 'hyperliquid-leaderboard', api }).leaderboard();
console.warn(`leaderboard: ${entries.length} traders, keeping ${LEADERBOARD_ROWS}`);
const trimmed = recorder.exchanges.map((exchange): RecordedExchange => {
  const body = exchange.response.body as { leaderboardRows: unknown[] };
  return {
    ...exchange,
    response: { ...exchange.response, body: { leaderboardRows: body.leaderboardRows.slice(0, LEADERBOARD_ROWS) } },
  };
});
save('hyperliquid-leaderboard.json', trimmed);
