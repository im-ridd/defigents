import { describe, expect, it } from 'vitest';
import { QueueBackground, type ReadableQueue } from './background.ts';
import { operatorSystem, type JobStatusRow } from './operator-system.ts';

const prices: JobStatusRow = {
  job: 'refresh-prices',
  queue: 'portfolio',
  lastStartedAt: new Date('2026-12-05T12:00:00Z'),
  lastFinishedAt: new Date('2026-12-05T12:00:04Z'),
  lastOk: true,
  lastResult: 120,
  lastError: null,
  lastSuccessAt: new Date('2026-12-05T12:00:04Z'),
  lastFailureAt: null,
  runs: 10,
  failures: 0,
};

describe('operator system', () => {
  it('joins each job with its schedule, lists scheduled jobs that never ran, recurring first', () => {
    const result = operatorSystem({
      apiVersion: 'abc',
      jobs: [prices, { ...prices, job: 'snapshot-wallet', lastOk: false, lastError: 'boom', lastResult: null }],
      schedules: [
        { queue: 'portfolio', job: 'refresh-prices', everyMs: 900_000, nextAt: new Date('2026-12-05T12:15:00Z') },
        { queue: 'history', job: 'refresh-yields', everyMs: 3_600_000, nextAt: null },
      ],
      queues: [{ name: 'portfolio', waiting: 1, active: 0, delayed: 3, failed: 0 }],
      worker: undefined,
      databaseBytes: 1024,
    });
    expect(result.jobs.map((j) => [j.job, j.everyMs, j.durationMs])).toEqual([
      ['refresh-prices', 900_000, 4000],
      ['refresh-yields', 3_600_000, null],
      ['snapshot-wallet', null, 4000],
    ]);
    expect(result.jobs[0]?.nextAt).toBe('2026-12-05T12:15:00.000Z');
    expect(result).toMatchObject({
      api: { version: 'abc' },
      worker: null,
      providers: [],
      database: { sizeBytes: 1024 },
    });
  });
});

describe('QueueBackground', () => {
  const queue: ReadableQueue = {
    name: 'portfolio',
    getJobCounts: () => Promise.resolve({ waiting: 2, active: 1, delayed: 5, failed: 0 }),
    getJobSchedulers: () => Promise.resolve([{ name: 'refresh-prices', every: 900_000, next: 1_796_000_000_000 }]),
  };

  it('reads counts and schedules, and the worker report when it is valid', async () => {
    const report = JSON.stringify({
      at: '2026-12-05T12:00:00Z',
      startedAt: '2026-12-05T10:00:00Z',
      version: 'v1',
      providers: [],
    });
    const background = new QueueBackground([queue], () => Promise.resolve(report));
    expect(await background.queues()).toEqual([{ name: 'portfolio', waiting: 2, active: 1, delayed: 5, failed: 0 }]);
    expect(await background.schedules()).toEqual([
      { queue: 'portfolio', job: 'refresh-prices', everyMs: 900_000, nextAt: new Date(1_796_000_000_000) },
    ]);
    expect(await background.workerStatus()).toMatchObject({ version: 'v1' });
    expect(await new QueueBackground([queue], () => Promise.resolve(null)).workerStatus()).toBeUndefined();
    expect(await new QueueBackground([queue], () => Promise.resolve('not json')).workerStatus()).toBeUndefined();
  });
});
