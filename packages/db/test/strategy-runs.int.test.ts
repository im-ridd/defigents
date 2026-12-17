import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { strategyRuns } from '../src/schema/index.ts';
import {
  finishStrategyRun,
  recentStrategyRuns,
  startStrategyRun,
  strategyRun,
  type StrategyRunStart,
} from '../src/strategy-runs.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

const RUN: StrategyRunStart = {
  strategy: 'trend-following',
  version: 1,
  market: 'venue:hyperliquid/perp:BTC',
  timeframe: '4h',
  params: { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' },
  costs: { takerFee: '0.00045' },
  periodFrom: new Date('2020-01-01T00:00:00Z'),
  verifyFrom: new Date('2024-01-01T00:00:00Z'),
  periodTo: new Date('2026-01-01T00:00:00Z'),
  origin: 'cli',
};

describe('strategy runs (Agents 4-5)', () => {
  it('records a run when it starts and its report when it ends, once', async () => {
    const id = randomUUID();
    expect(await startStrategyRun(handle.db, id, RUN)).toBe(true);
    expect(await startStrategyRun(handle.db, id, RUN)).toBe(false);
    expect(await strategyRun(handle.db, id)).toMatchObject({ status: 'running', report: null, finishedAt: null });

    const report = { calibration: { metrics: { totalReturn: 0.1 } }, verification: { metrics: { totalReturn: 0.05 } } };
    expect(await finishStrategyRun(handle.db, id, { status: 'done', report })).toBe(true);
    // An ended run stays as it ended.
    expect(await finishStrategyRun(handle.db, id, { status: 'failed', error: 'late' })).toBe(false);
    const done = await strategyRun(handle.db, id);
    expect(done).toMatchObject({ ...RUN, id, status: 'done', report, error: null });
    expect(done?.finishedAt).toBeInstanceOf(Date);

    const recent = await recentStrategyRuns(handle.db, 50);
    expect(recent.find((r) => r.id === id)).toMatchObject({
      calibration: { totalReturn: 0.1 },
      verification: { totalReturn: 0.05 },
    });
  });

  it('records a failure with its reason', async () => {
    const id = randomUUID();
    await startStrategyRun(handle.db, id, { ...RUN, origin: 'operator' });
    expect(await finishStrategyRun(handle.db, id, { status: 'failed', error: 'no candles' })).toBe(true);
    expect(await strategyRun(handle.db, id)).toMatchObject({ status: 'failed', error: 'no candles', report: null });
  });

  it('refuses a malformed run, and any direct write by the application role', async () => {
    await expectDbRefusal(
      startStrategyRun(handle.db, randomUUID(), { ...RUN, verifyFrom: RUN.periodTo }),
      /strategy_runs_period/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(
      startStrategyRun(handle.db, randomUUID(), { ...RUN, timeframe: '2h' }),
      /strategy_runs_names/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(
      handle.db.insert(strategyRuns).values({
        id: randomUUID(),
        strategy: RUN.strategy,
        version: 1,
        market: RUN.market,
        timeframe: '4h',
        params: {},
        costs: {},
        periodFrom: RUN.periodFrom,
        verifyFrom: RUN.verifyFrom,
        periodTo: RUN.periodTo,
        status: 'done',
        origin: 'cli',
      }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });
});
