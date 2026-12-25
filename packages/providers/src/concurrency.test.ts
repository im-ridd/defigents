import { describe, expect, it } from 'vitest';
import { mapConcurrent } from './concurrency.ts';

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('mapConcurrent', () => {
  it('never runs more than the limit together, and keeps the order of the items', async () => {
    let running = 0;
    let most = 0;
    const answer = await mapConcurrent([5, 1, 4, 2, 3], 2, async (n) => {
      running += 1;
      most = Math.max(most, running);
      await wait(n);
      running -= 1;
      return n * 10;
    });
    expect(answer).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });

  it('throws the first failure and starts nothing after it', async () => {
    const started: number[] = [];
    const work = async (n: number): Promise<number> => {
      started.push(n);
      await wait(1);
      if (n === 1) throw new Error('down');
      return n;
    };
    await expect(mapConcurrent([1, 2, 3, 4, 5, 6], 2, work)).rejects.toThrow('down');
    await wait(20);
    expect(started).toEqual([1, 2]);
  });

  it('answers nothing for no items', async () => {
    await expect(mapConcurrent([], 3, () => Promise.resolve(1))).resolves.toEqual([]);
  });
});
