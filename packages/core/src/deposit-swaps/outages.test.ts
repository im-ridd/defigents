import { describe, expect, it } from 'vitest';
import { SWAP_OUTAGES_TO_PAUSE, SWAP_PAUSE_MINUTES, SwapOutages } from './outages.ts';
import { isSignedRoute, SWAP_PROVIDERS } from './providers.ts';

const PAUSE = SWAP_PAUSE_MINUTES * 60_000;

function setup() {
  const clock = { now: 1000 };
  const outages = new SwapOutages(() => clock.now);
  const fail = (times: number, kind: 'quote' | 'open' = 'quote') =>
    Array.from({ length: times }, () => outages.failed('relay', kind));
  return { clock, outages, fail };
}

describe('the providers that stop answering', () => {
  it('leaves one out after a few outages in a row, and says it once', () => {
    const { outages, fail } = setup();
    expect(fail(SWAP_OUTAGES_TO_PAUSE - 1)).toEqual([false, false]);
    expect(outages.paused('relay')).toBe(false);
    expect(fail(2)).toEqual([true, false]);
    expect(outages.paused('relay')).toBe(true);
    expect(outages.paused('across')).toBe(false);
  });

  it('starts again from zero at every answer', () => {
    const { outages, fail } = setup();
    fail(2);
    outages.answered('relay', 'quote');
    expect(fail(2)).toEqual([false, false]);
    expect(outages.paused('relay')).toBe(false);
  });

  it('tries it again after the pause: one outage leaves it out once more, an answer brings it back', () => {
    const { clock, outages, fail } = setup();
    fail(3);
    clock.now += PAUSE - 1;
    expect(outages.paused('relay')).toBe(true);
    clock.now += 1;
    expect(outages.paused('relay')).toBe(false);
    expect(fail(1)).toEqual([false]);
    expect(outages.paused('relay')).toBe(true);
    clock.now += PAUSE;
    outages.answered('relay', 'quote');
    expect(fail(1)).toEqual([false]);
    expect(outages.paused('relay')).toBe(false);
  });

  it('leaves out one that quotes and never opens', () => {
    const { outages, fail } = setup();
    fail(2, 'open');
    outages.answered('relay', 'quote');
    expect(fail(1, 'open')).toEqual([true]);
    expect(outages.paused('relay')).toBe(true);
  });
});

describe('the providers of a swap', () => {
  it('tells the services from the routes we would sign', () => {
    expect(SWAP_PROVIDERS.filter((id) => !isSignedRoute(id))).toEqual([
      'near-intents',
      'relay',
      'chainflip',
      'thorchain',
    ]);
    expect(SWAP_PROVIDERS.filter(isSignedRoute)).toHaveLength(5);
  });
});
