/**
 * A backtest from the command line (Agents 4-5): a strategy of the catalog on the history in the
 * database, printed as a summary; `--save` records it in `strategy_runs` as the operator page does.
 *
 *   pnpm --filter @defigents/worker backtest --strategy trend-following --market BTC \
 *     --from 2020-01-01 --to 2026-12-01 [--verify-from 2025-01-01] [--budget 1000] [--risk medium] \
 *     [--sides both] [--version 1] [--save] [--json report.json]
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createDatabase } from '@defigents/db';
import {
  HYPERLIQUID_WEIGHT_PER_MINUTE,
  HyperliquidApi,
  HyperliquidExchange,
  HyperliquidVenue,
  WeightBudget,
} from '@defigents/hyperliquid';
import { backtestRequestSchema } from '@defigents/jobs';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { z } from 'zod';
import { PostgresBacktestStore } from '../backtest-store.ts';
import { runStrategyBacktest, type BacktestStore } from '../jobs/backtest.ts';
import { backtestSummary } from '../jobs/backtest-summary.ts';
import { redact } from '../log.ts';

const DAY = 86_400_000;

const { values } = parseArgs({
  // pnpm passes on a `--` before the arguments.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    strategy: { type: 'string', default: 'trend-following' },
    version: { type: 'string' },
    market: { type: 'string', default: 'BTC' },
    budget: { type: 'string', default: '1000' },
    risk: { type: 'string' },
    sides: { type: 'string' },
    from: { type: 'string', default: '2020-01-01' },
    to: { type: 'string' },
    'verify-from': { type: 'string' },
    save: { type: 'boolean', default: false },
    json: { type: 'string' },
  },
});

const isoDay = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : new Date(`${value}T00:00:00Z`).toISOString();

function hyperliquidVenue(): HyperliquidVenue {
  const gate = (service: string): ProviderGate =>
    new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 });
  const api = new HyperliquidApi({
    info: new HttpClient(gate('hyperliquid')),
    stats: new HttpClient(gate('hyperliquid-stats')),
    budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE),
  });
  const exchange = new HyperliquidExchange({ http: new HttpClient(gate('hyperliquid-exchange')), network: 'mainnet' });
  return new HyperliquidVenue({ id: 'hyperliquid-venue-mainnet', network: 'mainnet', api, exchange });
}

/** Without `--save` nothing is written: the run only prints. */
function unsaved(store: BacktestStore): BacktestStore {
  return {
    candles: (...args) => store.candles(...args),
    funding: (...args) => store.funding(...args),
    start: () => Promise.resolve(true),
    finish: () => Promise.resolve(true),
  };
}

async function main(): Promise<void> {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const request = backtestRequestSchema.parse({
    runId: randomUUID(),
    strategy: values.strategy,
    version: values.version === undefined ? undefined : Number(values.version),
    market: values.market,
    budget: values.budget,
    risk: values.risk,
    sides: values.sides,
    from: isoDay(values.from),
    verifyFrom: isoDay(values['verify-from']),
    to: isoDay(values.to) ?? new Date(today).toISOString(),
  });
  const database = createDatabase({
    connectionString: z.string().min(1).parse(process.env.APP_DATABASE_URL),
    maxConnections: 2,
    applicationName: 'defigents-backtest',
  });
  try {
    const postgres = new PostgresBacktestStore(database.db);
    const venue = hyperliquidVenue();
    const started = Date.now();
    const outcome = await runStrategyBacktest(request, 'cli', {
      store: values.save ? postgres : unsaved(postgres),
      instruments: () => venue.instruments(),
    });
    if (outcome.status === 'failed') throw new Error(outcome.error);
    const lines = backtestSummary(outcome.report);
    process.stdout.write(`${lines.join('\n')}\n`);
    const saved = values.save ? `Saved as run ${request.runId}` : 'Not saved';
    process.stdout.write(`${saved} · ${String(Date.now() - started)} ms\n`);
    if (values.json !== undefined) writeFileSync(values.json, `${JSON.stringify(outcome.report, null, 2)}\n`);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? redact(error.message) : 'unknown'}`);
  process.exitCode = 1;
});
