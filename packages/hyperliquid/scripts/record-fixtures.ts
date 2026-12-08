/**
 * Records the Hyperliquid fixtures from the public API (no key needed), ONCE: account, the last
 * minute of fills and the account curves of an HLP strategy account (a protocol vault, public),
 * the leaderboard, cut to its first 30 rows (the real file is ~40 MB), and the market context
 * (metaAndAssetCtxs and predictedFundings, cut to their first 60 coins), and the vaults (the
 * open ones from $100k plus a few others, without their PnL series: the real file is ~14 MB).
 * Run manually: `pnpm --filter @defigents/hyperliquid record-fixtures` (everything) or
 * `... record-fixtures market` / `... record-fixtures vaults` (one part only). Only public data is used.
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
  HyperliquidMarket,
  HyperliquidVaults,
  WeightBudget,
} from '../src/index.ts';
import { HLP_STRATEGY } from '../src/test-addresses.ts';

const LEADERBOARD_ROWS = 30;
const MARKET_COINS_KEPT = 60;
const VAULT_MIN_TVL = 100_000;
const OTHER_VAULTS_KEPT = 12;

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

/** The market answers cut to their first coins: the universe, its contexts and their fundings. */
function trimMarket(exchanges: readonly RecordedExchange[]): RecordedExchange[] {
  const typeOf = (e: RecordedExchange): string | undefined => (e.request.body as { type?: string } | undefined)?.type;
  const kept = new Set<string>();
  const cut = exchanges.map((exchange): RecordedExchange => {
    if (typeOf(exchange) !== 'metaAndAssetCtxs') return exchange;
    const [meta, ctxs] = exchange.response.body as [{ universe: { name: string }[] }, unknown[]];
    const universe = meta.universe.slice(0, MARKET_COINS_KEPT);
    for (const asset of universe) kept.add(asset.name);
    const body = [{ ...meta, universe }, ctxs.slice(0, MARKET_COINS_KEPT)];
    return { ...exchange, response: { ...exchange.response, body } };
  });
  return cut.map((exchange): RecordedExchange => {
    if (typeOf(exchange) !== 'predictedFundings') return exchange;
    const body = (exchange.response.body as [string, unknown][]).filter(([coin]) => kept.has(coin));
    return { ...exchange, response: { ...exchange.response, body } };
  });
}

async function recordMarket(): Promise<void> {
  recorder.exchanges.length = 0;
  const figures = await new HyperliquidMarket({ id: 'hyperliquid-market', api }).metrics();
  console.warn(`market: ${figures.length} figures`);
  save('hyperliquid-market.json', {
    recordedAt: new Date().toISOString(),
    exchanges: trimMarket(recorder.exchanges),
  });
}

interface RawVault {
  readonly summary: { readonly tvl: string; readonly isClosed: boolean };
}

/** The big open vaults and a few others (closed, small, HLP strategies), without the PnL series. */
function trimVaults(rows: readonly RawVault[]): unknown[] {
  const big = (row: RawVault): boolean => !row.summary.isClosed && Number(row.summary.tvl) >= VAULT_MIN_TVL;
  const kept = [...rows.filter(big), ...rows.filter((row) => !big(row)).slice(0, OTHER_VAULTS_KEPT)];
  return kept.map((row) => ({ ...row, pnls: [] }));
}

async function recordVaults(): Promise<void> {
  recorder.exchanges.length = 0;
  const vaults = await new HyperliquidVaults({ id: 'hyperliquid-vaults', api }).vaults();
  console.warn(`vaults: ${vaults.length} open`);
  save(
    'hyperliquid-vaults.json',
    recorder.exchanges.map((exchange): RecordedExchange => ({
      ...exchange,
      response: { ...exchange.response, body: trimVaults(exchange.response.body as RawVault[]) },
    })),
  );
}

if (process.argv[2] === 'market') {
  await recordMarket();
  process.exit(0);
}
if (process.argv[2] === 'vaults') {
  await recordVaults();
  process.exit(0);
}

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
await recordMarket();
await recordVaults();
