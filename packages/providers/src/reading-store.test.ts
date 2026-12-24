import { describe, expect, it } from 'vitest';
import { MemoryReadingStore } from './reading-store.ts';
import { ManualClock } from './testing/index.ts';

describe('MemoryReadingStore', () => {
  it('gives a reading back until its time is over', async () => {
    const clock = new ManualClock();
    const store = new MemoryReadingStore(clock);
    expect(await store.get('wallet')).toBeUndefined();
    await store.keep('wallet', [{ quantity: '12' }], 1000);
    clock.advance(999);
    expect(await store.get('wallet')).toEqual([{ quantity: '12' }]);
    clock.advance(1);
    expect(await store.get('wallet')).toBeUndefined();
  });

  it('keeps the last reading of a key, as it was when it was kept', async () => {
    const store = new MemoryReadingStore(new ManualClock());
    const reading = ['first'];
    await store.keep('wallet', reading, 1000);
    reading.push('changed later');
    expect(await store.get('wallet')).toEqual(['first']);
    await store.keep('wallet', ['second'], 1000);
    expect(await store.get('wallet')).toEqual(['second']);
  });
});
