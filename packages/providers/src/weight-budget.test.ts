import { describe, expect, it } from 'vitest';
import { ManualClock } from './testing/index.ts';
import { WeightBudget } from './weight-budget.ts';

describe('WeightBudget', () => {
  it('waits for the oldest weight to leave the minute when the budget is full', async () => {
    const clock = new ManualClock(0);
    const budget = new WeightBudget(100, clock);
    await budget.reserve(60);
    budget.charge(30);
    expect(budget.usedInLastMinute()).toBe(90);
    await budget.reserve(20);
    expect(clock.sleeps).toEqual([60_000]);
    expect(budget.usedInLastMinute()).toBe(20);
  });

  it('never asks for more than the whole budget', async () => {
    const clock = new ManualClock(0);
    const budget = new WeightBudget(50, clock);
    await budget.reserve(500);
    expect(budget.usedInLastMinute()).toBe(50);
    expect(clock.sleeps).toEqual([]);
  });
});
