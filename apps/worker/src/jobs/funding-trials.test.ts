import { decimal } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import type { FundingTrialState } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { FakeVenue, MemoryFundingStore } from '../../test/funding-fakes.ts';
import { FundingTrialRunner } from './funding-trials.ts';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 23, 16, 5);
const CONFIG = { objective: 'income', capital: '1000', venues: ['hyperliquid', 'pacifica'] };

function setup() {
  const clock = new ManualClock(START);
  const store = new MemoryFundingStore();
  const hyperliquid = new FakeVenue('hyperliquid');
  const pacifica = new FakeVenue('pacifica');
  const runner = new FundingTrialRunner({ venues: [hyperliquid, pacifica], store, clock });
  const kinds = (): string[][] => store.kinds();
  return { clock, store, hyperliquid, pacifica, runner, kinds };
}

describe('the steps of the funding trials', () => {
  it('reads nothing when no trial is open', async () => {
    const { runner, hyperliquid } = setup();
    hyperliquid.down = true;
    expect(await runner.step()).toBe(0);
  });

  it('opens at the first step, is paid by the hour and closes when asked', async () => {
    const { clock, store, runner, kinds } = setup();
    store.add('a', CONFIG);
    expect(await runner.step()).toBe(1);
    // 16:00 is the hour going on: it is paid at 17:00.
    store.paidRates = [
      { venue: 'pacifica', coin: 'SOL', hour: Date.UTC(2026, 11, 23, 16), rate: decimal('0.001') },
      { venue: 'hyperliquid', coin: 'SOL', hour: Date.UTC(2026, 11, 23, 16), rate: decimal('0.0001') },
    ];
    clock.advance(HOUR);
    await runner.step();
    const [first, second] = store.steps;
    // Short 160 USD at 0.1%, long at 0.01%.
    expect(Number(second?.equity) - Number(first?.equity)).toBeCloseTo(0.144);
    store.stop('a');
    await runner.step();
    expect(kinds()).toEqual([['opened'], [], ['closed', 'stopped']]);
    expect(store.steps[2]?.stopped).toBe(true);
    expect(store.rows.size).toBe(0);
  });

  it('reviews the pairs once a day and leaves the ones that faded', async () => {
    const { clock, store, runner, kinds } = setup();
    store.add('a', CONFIG);
    await runner.step();
    store.yearly = { SOL: 0 };
    clock.advance(HOUR);
    await runner.step();
    clock.advance(8 * HOUR);
    await runner.step();
    expect(kinds()).toEqual([['opened'], [], ['closed']]);
  });

  it('keeps a pair while a venue does not answer, and says that it failed', async () => {
    const { clock, store, pacifica, runner, kinds } = setup();
    store.add('a', CONFIG);
    await runner.step();
    pacifica.down = true;
    clock.advance(HOUR);
    await expect(runner.step()).rejects.toThrow('pacifica is down');
    // The step is saved all the same.
    expect(kinds()).toEqual([['opened'], []]);
    // Just after midnight the review waits for the venue; from 6:00 it goes on without.
    clock.advance(8 * HOUR);
    await expect(runner.step()).rejects.toThrow();
    const reviewed = () => (store.rows.get('a')?.state as FundingTrialState).reviewedDay;
    const before = reviewed();
    clock.advance(6 * HOUR);
    await expect(runner.step()).rejects.toThrow();
    expect(reviewed()).toBe(Number(before) + 1);
    // It cannot close without a book: it stays open and asks to stop again later.
    store.stop('a');
    await expect(runner.step()).rejects.toThrow();
    expect(kinds().at(-1)).toEqual(['error']);
    pacifica.down = false;
    await runner.step();
    expect(kinds().at(-1)).toEqual(['closed', 'stopped']);
  });

  it('settles a market that a venue closed', async () => {
    const { clock, store, pacifica, runner, kinds } = setup();
    store.add('a', CONFIG);
    await runner.step();
    pacifica.coins = [];
    clock.advance(HOUR);
    await runner.step();
    expect(kinds()).toEqual([['opened'], ['closed']]);
  });

  it('steps each trial on its own and reads a book once for all', async () => {
    const { store, pacifica, runner, kinds } = setup();
    store.add('broken', { objective: 'income' });
    store.add('a', CONFIG);
    store.add('b', { ...CONFIG, objective: 'points' });
    await expect(runner.step()).rejects.toThrow('Choose an objective');
    expect(kinds()).toEqual([['opened'], ['opened']]);
    expect(pacifica.booksRead).toBe(1);
  });

  it('never runs two steps together', async () => {
    const { store, runner, kinds } = setup();
    store.add('a', CONFIG);
    await Promise.all([runner.step(), runner.step()]);
    expect(kinds()).toEqual([['opened'], []]);
  });
});
