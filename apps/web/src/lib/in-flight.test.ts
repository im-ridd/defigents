import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askAgain, forgetInFlight, shareInFlight } from './in-flight.ts';

describe('shareInFlight', () => {
  beforeEach(() => {
    forgetInFlight();
  });

  it('asks once for the same key while the request is on its way, and again afterwards', async () => {
    const fetcher = vi.fn(() => Promise.resolve('wallets'));
    const together = await Promise.all([shareInFlight('wallets', fetcher), shareInFlight('wallets', fetcher)]);
    expect(together).toEqual(['wallets', 'wallets']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await shareInFlight('wallets', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps different keys apart, and never shares without a key', async () => {
    const fetcher = vi.fn(() => Promise.resolve(1));
    await Promise.all([shareInFlight('a', fetcher), shareInFlight('b', fetcher)]);
    await Promise.all([shareInFlight(undefined, fetcher), shareInFlight(undefined, fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('tells everyone a failure and tries again next time', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('down')));
    const both = await Promise.allSettled([shareInFlight('a', failing), shareInFlight('a', failing)]);
    expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(failing).toHaveBeenCalledTimes(1);
    await expect(shareInFlight('a', () => Promise.resolve('up'))).resolves.toBe('up');
  });

  it('asks again after a change, once for all who ask in the same go', async () => {
    vi.useFakeTimers();
    const old = Promise.withResolvers<string>();
    const before = shareInFlight('wallets', () => old.promise);
    vi.advanceTimersByTime(500);
    const fetcher = vi.fn(() => Promise.resolve('fresh'));
    const fresh = Promise.all([askAgain('wallets', fetcher), askAgain('wallets', fetcher)]);
    old.resolve('old');
    expect([await before, ...(await fresh)]).toEqual(['old', 'fresh', 'fresh']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('forgets what was asked before a sign-out', async () => {
    const first = Promise.withResolvers<string>();
    const before = shareInFlight('me', () => first.promise);
    forgetInFlight();
    const after = shareInFlight('me', () => Promise.resolve('second'));
    first.resolve('first');
    expect([await before, await after]).toEqual(['first', 'second']);
  });
});
