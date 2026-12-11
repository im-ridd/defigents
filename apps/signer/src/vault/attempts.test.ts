import { describe, expect, it } from 'vitest';
import { TooManyAttemptsError } from '../errors.ts';
import { createAttemptLimiter } from './attempts.ts';
import { createSerialQueue } from './serial.ts';

describe('attempt limiter', () => {
  it('refuses once the failures fill the window, and forgets them when they leave it', () => {
    let now = 0;
    const limiter = createAttemptLimiter({ maxFailures: 3, windowMs: 100, now: () => now });
    for (let i = 0; i < 3; i++) {
      limiter.check();
      limiter.recordFailure();
      now += 10;
    }
    expect(() => {
      limiter.check();
    }).toThrow(TooManyAttemptsError);
    now = 101;
    expect(() => {
      limiter.check();
    }).not.toThrow();
  });

  it('starts over after a success', () => {
    const limiter = createAttemptLimiter({ maxFailures: 1, windowMs: 1000 });
    limiter.recordFailure();
    expect(() => {
      limiter.check();
    }).toThrow(TooManyAttemptsError);
    limiter.reset();
    expect(() => {
      limiter.check();
    }).not.toThrow();
  });
});

describe('serial queue', () => {
  it('runs tasks one at a time, in order, even when one fails', async () => {
    const serial = createSerialQueue();
    const order: string[] = [];
    const slow = serial(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push('slow');
      throw new Error('boom');
    });
    const fast = serial(() => {
      order.push('fast');
      return Promise.resolve('done');
    });
    await expect(slow).rejects.toThrow('boom');
    expect(await fast).toBe('done');
    expect(order).toEqual(['slow', 'fast']);
  });
});
