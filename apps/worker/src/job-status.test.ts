import { describe, expect, it } from 'vitest';
import { jobRun } from './job-status.ts';

describe('jobRun', () => {
  const job = { name: 'refresh-prices', processedOn: 1_000, finishedOn: 4_000 };

  it('keeps the times, and the number a job answers with', () => {
    expect(jobRun(job, 'portfolio', { result: 42 })).toEqual({
      job: 'refresh-prices',
      queue: 'portfolio',
      startedAt: new Date(1_000),
      finishedAt: new Date(4_000),
      ok: true,
      result: 42,
      error: null,
    });
    // A summary object is not a count.
    expect(jobRun(job, 'portfolio', { result: { status: 'done' } })?.result).toBeNull();
  });

  it('keeps the error of a failed run', () => {
    expect(jobRun(job, 'history', { error: new Error('HTTP 429') })).toMatchObject({
      ok: false,
      error: 'Error: HTTP 429',
      result: null,
    });
  });

  it('skips a job that never started', () => {
    expect(jobRun({ name: 'x' } as Parameters<typeof jobRun>[0], 'portfolio', {})).toBeUndefined();
  });
});
