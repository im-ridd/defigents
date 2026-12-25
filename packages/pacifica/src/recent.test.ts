import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { Recent } from './recent.ts';

describe('Recent', () => {
  it('reads once for those who ask together or soon after, then again', async () => {
    const clock = new ManualClock(1000);
    let reads = 0;
    const recent = new Recent(() => Promise.resolve(++reads), 2000, clock);
    expect(await Promise.all([recent.get(), recent.get()])).toEqual([1, 1]);
    await clock.sleep(1999);
    expect(await recent.get()).toBe(1);
    await clock.sleep(1);
    expect(await recent.get()).toBe(2);
  });

  it('does not keep a failure', async () => {
    const answers = [() => Promise.reject(new Error('down')), () => Promise.resolve('up')];
    const recent = new Recent(() => (answers.shift() ?? (() => Promise.resolve('none')))(), 2000, new ManualClock());
    await expect(recent.get()).rejects.toThrow('down');
    expect(await recent.get()).toBe('up');
  });
});
