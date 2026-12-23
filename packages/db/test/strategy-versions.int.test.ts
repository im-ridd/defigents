import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { strategyVersions } from '../src/schema/index.ts';
import { finishStrategyRun, startStrategyRun } from '../src/strategy-runs.ts';
import {
  latestRunCurves,
  latestStrategyRuns,
  registerStrategyVersion,
  saveStrategyResults,
  setStrategyStage,
  strategyVersionRows,
  type StrategyVersionRow,
} from '../src/strategy-versions.ts';
import { appDatabase, createWorkspace, expectDbRefusal, ownerClient } from './helpers.ts';

let handle: DatabaseHandle;
let owner: pg.Client;
let operator: string;
let someone: string;

const definition = (id: string, version = 1, extra: Record<string, unknown> = {}) => ({
  id,
  version,
  paperOnly: false,
  ...extra,
});

async function row(strategy: string, version = 1): Promise<StrategyVersionRow | undefined> {
  return (await strategyVersionRows(handle.db)).find((r) => r.strategy === strategy && r.version === version);
}

const move = (strategy: string, from: string, to: string, userId = operator, results: unknown = null) =>
  setStrategyStage(handle.db, userId, { strategy, version: 1, from, to, results });

beforeAll(async () => {
  handle = appDatabase();
  owner = await ownerClient();
  operator = (await createWorkspace(handle.db, 'Operator of the stages')).userId;
  someone = (await createWorkspace(handle.db, 'Someone else')).userId;
  // The platform's own account came from a command line link.
  await owner.query(
    `INSERT INTO bootstrap_tokens (token_hash, expires_at, used_at, used_by) VALUES ($1, now(), now(), $2)`,
    [randomBytes(32).toString('hex'), operator],
  );
});

afterAll(async () => {
  await owner.end();
  await handle.close();
});

describe('strategy versions (Agents 4-8)', () => {
  it('starts with the versions that already ran in paper', async () => {
    for (const id of ['trend-following', 'breakout', 'support-resistance']) {
      expect(await row(id)).toMatchObject({ stage: 'paper', definition: null, definitionAt: null });
    }
    // Their first registration freezes the definition they run with.
    expect(await registerStrategyVersion(handle.db, 'breakout', 1, definition('breakout'))).toBe(true);
    expect(await registerStrategyVersion(handle.db, 'breakout', 1, definition('breakout', 1, { x: 1 }))).toBe(false);
    expect(await row('breakout')).toMatchObject({ definition: definition('breakout'), definitionAt: null });
  });

  it('registers a new version as a draft, and follows its definition until it goes to paper', async () => {
    const id = 'follows-the-file';
    expect(await registerStrategyVersion(handle.db, id, 1, definition(id))).toBe(true);
    expect(await registerStrategyVersion(handle.db, id, 1, definition(id))).toBe(false);
    expect(await row(id)).toMatchObject({ stage: 'draft', definitionAt: null, results: null });
    const edited = definition(id, 1, { leverage: 2 });
    expect(await registerStrategyVersion(handle.db, id, 1, edited)).toBe(true);
    expect(await row(id)).toMatchObject({ definition: edited, definitionAt: expect.any(Date) as Date });

    expect(await move(id, 'draft', 'backtest')).toBe(true);
    expect(await move(id, 'backtest', 'paper')).toBe(true);
    expect(await registerStrategyVersion(handle.db, id, 1, definition(id))).toBe(false);
    expect(await row(id)).toMatchObject({ stage: 'paper', definition: edited });
  });

  it('moves one stage at a time, never back, and only from the stage the caller saw', async () => {
    const id = 'one-at-a-time';
    await registerStrategyVersion(handle.db, id, 1, definition(id));
    expect(await move(id, 'draft', 'paper')).toBe(false);
    expect(await move(id, 'backtest', 'paper')).toBe(false);
    expect(await move(id, 'draft', 'nowhere')).toBe(false);
    for (const [from, to] of [
      ['draft', 'backtest'],
      ['backtest', 'paper'],
      ['paper', 'live'],
      ['live', 'published'],
    ] as const) {
      expect(await move(id, from, to, operator, { at: to })).toBe(true);
    }
    expect(await move(id, 'published', 'live')).toBe(false);
    const published = await row(id);
    expect(published).toMatchObject({ stage: 'published', results: { at: 'published' }, retiredAt: null });
    expect(published?.publishedAt).toBeInstanceOf(Date);

    // Retired for good, with the results it had.
    expect(await move(id, 'published', 'retired')).toBe(true);
    expect(await move(id, 'retired', 'retired')).toBe(false);
    expect(await move(id, 'retired', 'draft')).toBe(false);
    const retired = await row(id);
    expect(retired).toMatchObject({ stage: 'retired', results: { at: 'published' } });
    expect(retired?.retiredAt).toBeInstanceOf(Date);
  });

  it('never takes a paper-only strategy past paper, but retires it', async () => {
    const id = 'only-in-paper';
    await registerStrategyVersion(handle.db, id, 1, definition(id, 1, { paperOnly: true }));
    await move(id, 'draft', 'backtest');
    expect(await move(id, 'backtest', 'paper')).toBe(true);
    expect(await move(id, 'paper', 'live')).toBe(false);
    expect(await move(id, 'paper', 'retired')).toBe(true);
  });

  it('changes nothing for anyone but the platform’s own account', async () => {
    const id = 'not-yours';
    await registerStrategyVersion(handle.db, id, 1, definition(id));
    expect(await move(id, 'draft', 'backtest', someone)).toBe(false);
    expect(await move(id, 'draft', 'retired', someone)).toBe(false);
    expect(await saveStrategyResults(handle.db, someone, id, 1, { paper: 1 })).toBe(false);
    expect(await saveStrategyResults(handle.db, operator, id, 1, { paper: 1 })).toBe(true);
    expect(await saveStrategyResults(handle.db, operator, id, 2, { paper: 1 })).toBe(false);
    expect(await row(id)).toMatchObject({ stage: 'draft', results: { paper: 1 } });
    await expectDbRefusal(
      handle.db.insert(strategyVersions).values({ strategy: 'by-hand', version: 1 }),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      registerStrategyVersion(handle.db, id, 1, definition('another')),
      /invalid strategy definition/,
      '22023',
    );
  });

  it('gives the newest completed backtest of each market', async () => {
    const strategy = 'latest-of-each';
    const run = async (coin: string, totalReturn: number | null) => {
      const id = randomUUID();
      await startStrategyRun(handle.db, id, {
        strategy,
        version: 1,
        market: `venue:hyperliquid/perp:${coin}`,
        timeframe: '1h',
        params: { market: coin },
        costs: {},
        periodFrom: new Date('2020-01-01T00:00:00Z'),
        verifyFrom: new Date('2024-01-01T00:00:00Z'),
        periodTo: new Date('2026-01-01T00:00:00Z'),
        origin: 'operator',
      });
      await finishStrategyRun(
        handle.db,
        id,
        totalReturn === null
          ? { status: 'failed', error: 'no candles' }
          : {
              status: 'done',
              report: {
                verification: {
                  metrics: { totalReturn, startEquity: '1000' },
                  curve: [{ time: 1, equity: String(1000 * (1 + totalReturn)) }],
                },
              },
            },
      );
    };
    await run('BTC', 0.1);
    await run('ETH', 0.3);
    await run('BTC', 0.2);
    await run('BTC', null);
    const latest = (await latestStrategyRuns(handle.db)).filter((r) => r.strategy === strategy);
    expect(latest.map((r) => [r.params, r.verification])).toEqual([
      [{ market: 'BTC' }, { totalReturn: 0.2, startEquity: '1000' }],
      [{ market: 'ETH' }, { totalReturn: 0.3, startEquity: '1000' }],
    ]);
    const curves = await latestRunCurves(handle.db, strategy, 1);
    expect(curves.map((r) => [r.params, r.curve, r.startEquity])).toEqual([
      [{ market: 'BTC' }, [{ time: 1, equity: '1200' }], '1000'],
      [{ market: 'ETH' }, [{ time: 1, equity: '1300' }], '1000'],
    ]);
    // The same runs as the figures: the curves go next to them.
    expect(curves.map((r) => r.createdAt)).toEqual(latest.map((r) => r.createdAt));
    expect(await latestRunCurves(handle.db, strategy, 2)).toEqual([]);
  });
});
