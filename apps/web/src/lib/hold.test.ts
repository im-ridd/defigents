import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hold } from './hold.ts';

describe('Hold', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const waited = async (hold: Hold): Promise<number> => {
    const from = Date.now();
    const over = hold.over().then(() => Date.now() - from);
    await vi.runAllTimersAsync();
    return over;
  };

  it('lets requests leave at once until the server refuses one', async () => {
    expect(await waited(new Hold())).toBe(0);
  });

  it('waits as long as the server says, a minute at most, and a few seconds when it does not say', async () => {
    const hold = new Hold();
    hold.start('12');
    expect(await waited(hold)).toBe(12_000);
    expect(await waited(hold)).toBe(0);
    hold.start('3600');
    expect(await waited(hold)).toBe(60_000);
    hold.start(null);
    expect(await waited(hold)).toBe(5000);
  });

  it('keeps the longest wait when several are refused', async () => {
    const hold = new Hold();
    hold.start('20');
    hold.start('3');
    expect(await waited(hold)).toBe(20_000);
  });
});
