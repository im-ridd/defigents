import { describe, expect, it } from 'vitest';
import { oneAtATime } from './one-at-a-time.ts';

describe('oneAtATime', () => {
  it('skips the runs that start while one is going, then runs again', async () => {
    const finish: ((count: number) => void)[] = [];
    const run = oneAtATime(
      'job',
      () =>
        new Promise<number>((resolve) => {
          finish.push(resolve);
        }),
    );
    // Three rounds left waiting by a restart: one works, the other two free their place at once.
    const first = run();
    await expect(run()).resolves.toBe(0);
    await expect(run()).resolves.toBe(0);
    expect(finish).toHaveLength(1);
    finish[0]?.(382);
    await expect(first).resolves.toBe(382);
    const next = run();
    expect(finish).toHaveLength(2);
    finish[1]?.(380);
    await expect(next).resolves.toBe(380);
  });

  it('runs again after a failure', async () => {
    let calls = 0;
    const run = oneAtATime('job', () => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('down')) : Promise.resolve(7);
    });
    await expect(run()).rejects.toThrow('down');
    await expect(run()).resolves.toBe(7);
  });
});
