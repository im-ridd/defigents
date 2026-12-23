import { catalogStrategy, type StrategyDefinition } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { StrategyCatalog, versionStanding } from './strategy-catalog.ts';
import { versionRow } from './strategy-fixtures.test-support.ts';
import { startableStrategies } from './strategy-view.ts';

const V1 = catalogStrategy('trend-following', 1).definition;
const V2: StrategyDefinition = { ...V1, version: 2, leverage: V1.leverage + 1 };
const V3: StrategyDefinition = { ...V1, version: 3, paperOnly: true };

function catalog(rows: Parameters<typeof versionRow>[0][], registered: string[] = []): StrategyCatalog {
  return new StrategyCatalog({
    rows: () => Promise.resolve(rows.map(versionRow)),
    register: (strategy, version) => {
      registered.push(`${strategy}@${String(version)}`);
      return Promise.resolve(true);
    },
    definitions: [V1, V2, V3],
  });
}

const json = (definition: StrategyDefinition): unknown => JSON.parse(JSON.stringify(definition));

describe('the catalog of the strategies’ versions', () => {
  it('registers every version of the repository; one the table does not know is a draft', async () => {
    const registered: string[] = [];
    const known = catalog([{ version: 1, stage: 'live' }], registered);
    await known.register();
    expect(registered).toEqual(['trend-following@1', 'trend-following@2', 'trend-following@3']);
    expect((await known.entries()).map((e) => e.stage)).toEqual(['live', 'draft', 'draft']);
    expect(await known.entry('trend-following', 9)).toBeUndefined();
  });

  it('notices a definition that changed since paper, not one still being written', async () => {
    const changed = async (stage: string, definition: unknown): Promise<boolean | undefined> =>
      (await catalog([{ version: 1, stage, definition }]).entry('trend-following', 1))?.changed;
    expect(await changed('paper', json(V1))).toBe(false);
    expect(await changed('paper', json(V2))).toBe(true);
    expect(await changed('backtest', json(V2))).toBe(false);
    // Not registered yet: there is nothing to compare with.
    expect(await changed('paper', null)).toBe(false);
  });

  it('offers a workspace only what it may start', async () => {
    const entries = await catalog([
      { version: 1, stage: 'published' },
      { version: 2, stage: 'live' },
      { version: 3, stage: 'paper' },
    ]).entries();
    const offered = (operator: boolean) => startableStrategies(entries, operator).map((s) => [s.version, s.modes]);
    expect(offered(true)).toEqual([
      [1, ['paper', 'live']],
      [2, ['paper', 'live']],
      [3, ['paper']],
    ]);
    expect(offered(false)).toEqual([[1, ['paper', 'live']]]);
  });

  it('tells a bot its version was retired, and the newest one it may move to in its mode', async () => {
    const entries = await catalog([
      { version: 1, stage: 'retired' },
      { version: 2, stage: 'live' },
      { version: 3, stage: 'paper' },
    ]).entries();
    const bot = { strategy: 'trend-following', version: 1 };
    expect(versionStanding(entries, { ...bot, mode: 'paper' }, true)).toEqual({ retired: true, newerVersion: 3 });
    expect(versionStanding(entries, { ...bot, mode: 'live' }, true)).toEqual({ retired: true, newerVersion: 2 });
    // Not published: another workspace has nothing to move to.
    expect(versionStanding(entries, { ...bot, mode: 'live' }, false)).toEqual({ retired: true, newerVersion: null });
    expect(versionStanding(entries, { ...bot, version: 3, mode: 'paper' }, true)).toEqual({
      retired: false,
      newerVersion: null,
    });
    expect(versionStanding(entries, { strategy: 'gone', version: 1, mode: 'paper' }, true).retired).toBe(false);
  });
});
