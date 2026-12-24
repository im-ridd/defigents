import { ManualClock } from '@defigents/providers/testing';
import type { PointsPlanState } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { FakeVenue, MemoryFundingStore } from '../../test/funding-fakes.ts';
import { FundingTrialRunner } from './funding-trials.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 24, 16, 5);
/** Three rounds: from 24 December at 16:00, a day each, to the end of the 26th. */
const PLAN = {
  kind: 'points-plan',
  campaign: 'pacifica',
  opposite: 'hyperliquid',
  volume: '2000',
  everyDays: 1,
  until: '2026-12-26',
  maxCost: '20',
};
const TRIAL = {
  objective: 'points',
  capital: '1000',
  venues: ['hyperliquid', 'pacifica', 'extended', 'lighter', 'aster'],
};
const COINS = { AAA: 0.6, BBB: 0.5, CCC: 0.4, DDD: 0.3, EEE: 0.2, FFF: 0.1 };

function setup() {
  const clock = new ManualClock(START);
  const store = new MemoryFundingStore();
  store.yearly = COINS;
  const venues = {
    hyperliquid: new FakeVenue('hyperliquid'),
    pacifica: new FakeVenue('pacifica'),
    extended: new FakeVenue('extended'),
    lighter: new FakeVenue('lighter'),
    aster: new FakeVenue('aster'),
    arch: new FakeVenue('arch'),
  };
  for (const venue of Object.values(venues)) venue.coins = Object.keys(COINS);
  const runner = new FundingTrialRunner({ venues: Object.values(venues), store, clock });
  const stateOf = (id: string): PointsPlanState => store.rows.get(id)?.state as PointsPlanState;
  const stepAfter = async (ms: number): Promise<void> => {
    clock.advance(ms);
    await runner.step();
  };
  return { clock, store, venues, runner, stateOf, stepAfter };
}

const OPENED = ['opened', 'opened', 'opened'];
const CLOSED = ['closed', 'closed', 'closed'];

describe('the steps of the points plans', () => {
  it('opens its pairs, changes them at every round and ends by itself after the last day', async () => {
    const { store, runner, stateOf, stepAfter } = setup();
    store.add('plan', PLAN);
    await runner.step();
    await stepAfter(HOUR);
    expect(stateOf('plan').book.positions.map((p) => p.coin)).toEqual(['AAA', 'BBB', 'CCC']);
    await stepAfter(23 * HOUR);
    expect(stateOf('plan').book.positions.map((p) => p.coin)).toEqual(['DDD', 'EEE', 'FFF']);
    await stepAfter(DAY);
    await stepAfter(8 * HOUR);
    expect(store.kinds()).toEqual([OPENED, [], [...CLOSED, ...OPENED], [...CLOSED, ...OPENED], [...CLOSED, 'stopped']]);
    const last = store.steps.at(-1);
    expect(last?.stopped).toBe(true);
    // Three rounds of 2,000 USD, but for the coins rounded down.
    expect(last?.events.at(-1)?.message).toContain('for 6000 USD of volume on Pacifica');
    expect(store.rows.size).toBe(0);
  });

  it('closes everything and stops once it cost as much as allowed', async () => {
    const { store, venues, runner, stepAfter } = setup();
    store.add('plan', { ...PLAN, maxCost: '6' });
    await runner.step();
    // Closing now would cost 0.6% of every leg.
    venues.pacifica.away = 0.003;
    venues.hyperliquid.away = 0.003;
    await stepAfter(HOUR);
    expect(store.kinds()).toEqual([OPENED, [...CLOSED, 'stopped']]);
    expect(store.steps.at(-1)?.events.at(-1)?.message).toContain('Stopped at its maximum cost');
  });

  it('waits while one of its venues does not answer, whatever the other one does', async () => {
    const { clock, store, venues, runner, stateOf, stepAfter } = setup();
    store.add('plan', PLAN);
    await runner.step();
    venues.pacifica.down = true;
    venues.hyperliquid.mark = '104';
    clock.advance(HOUR);
    await expect(runner.step()).rejects.toThrow('pacifica is down');
    // Judged on the price of one venue alone, it would be past its maximum cost.
    expect(store.kinds()).toEqual([OPENED, []]);
    expect(stateOf('plan').ending).toBeNull();
    venues.pacifica.down = false;
    venues.pacifica.mark = '104';
    await stepAfter(HOUR);
    expect(store.kinds().at(-1)).toEqual([]);
  });

  it('looks again at the next step when no order book could be read', async () => {
    const { store, venues, runner, stepAfter } = setup();
    store.add('plan', PLAN);
    venues.pacifica.booksDown = true;
    await runner.step();
    venues.pacifica.booksDown = false;
    await stepAfter(HOUR);
    expect(store.kinds()).toEqual([[], OPENED]);
  });

  it('says what it waits for, once a day', async () => {
    const { store, runner, stepAfter } = setup();
    store.yearly = {};
    store.add('plan', PLAN);
    await runner.step();
    await stepAfter(HOUR);
    await stepAfter(23 * HOUR);
    expect(store.kinds()).toEqual([['skipped'], [], ['skipped', 'skipped']]);
    expect(store.steps[0]?.events[0]?.message).toContain('has to be known for 72 hours first');
    expect(store.steps[2]?.events[0]?.message).toContain('Round 1 passed without a pair');
  });

  it('closes when the operator asks', async () => {
    const { store, runner, stepAfter } = setup();
    store.add('plan', PLAN);
    await runner.step();
    store.stop('plan');
    await stepAfter(HOUR);
    expect(store.kinds()).toEqual([OPENED, [...CLOSED, 'stopped']]);
  });

  it('is paid the funding of both its venues', async () => {
    const { store, runner, stepAfter } = setup();
    store.add('plan', PLAN);
    await runner.step();
    const hour = Date.UTC(2026, 11, 24, 16);
    const rate = '0.0001' as (typeof store.paidRates)[number]['rate'];
    store.paidRates = [{ venue: 'pacifica', coin: 'AAA', hour, rate }];
    await stepAfter(HOUR);
    // Short 333.33 USD at 0.01%.
    expect(Number(store.steps[1]?.equity) - Number(store.steps[0]?.equity)).toBeCloseTo(0.033333, 5);
  });

  it('asks only the venues that the open plans and trials need', async () => {
    const { store, venues, runner } = setup();
    store.add('plan', { ...PLAN, campaign: 'arch' });
    await runner.step();
    const read = (): Record<string, number> =>
      Object.fromEntries(Object.values(venues).map((v) => [v.venue, v.quotesRead]));
    expect(read()).toEqual({ hyperliquid: 1, arch: 1, pacifica: 0, extended: 0, lighter: 0, aster: 0 });
    store.rows.clear();
    store.add('trial', TRIAL);
    await runner.step();
    expect(read()).toEqual({ hyperliquid: 2, arch: 1, pacifica: 1, extended: 1, lighter: 1, aster: 1 });
  });

  it('leaves the other plans and the trials alone when one cannot be read', async () => {
    const { store, runner } = setup();
    store.add('broken', { kind: 'points-plan', campaign: 'arch' });
    store.add('plan', PLAN);
    store.add('trial', TRIAL);
    await expect(runner.step()).rejects.toThrow('Choose the venue of the other leg');
    expect(store.steps.map((s) => s.id)).toEqual(['trial', 'plan']);
  });

  it('never changes what a trial does, whatever the plans beside it do', async () => {
    const live = async (withPlans: boolean) => {
      const { clock, store, venues, runner } = setup();
      store.add('trial', TRIAL);
      if (withPlans) {
        store.add('pacifica', { ...PLAN, until: '2026-12-31' });
        store.add('arch', { ...PLAN, campaign: 'arch', until: '2026-12-31' });
      }
      const hour = Date.UTC(2026, 11, 24, 17);
      const rate = '0.0002' as (typeof store.paidRates)[number]['rate'];
      store.paidRates = [{ venue: 'pacifica', coin: 'AAA', hour, rate }];
      for (let i = 0; i < 40; i++) {
        // Now and then a venue goes its own way, another does not answer, and the fundings change.
        venues.pacifica.mark = i % 9 === 4 ? '107' : '100';
        venues.extended.mark = i % 11 === 6 ? '94' : '100';
        venues.lighter.down = i % 13 === 5;
        venues.arch.down = i % 7 === 3;
        venues.aster.away = (i % 5) / 10_000;
        store.yearly = i % 20 < 10 ? COINS : { AAA: -0.4, BBB: 0.01, DDD: 0.9, EEE: 0.3 };
        await runner.step().catch(() => undefined);
        clock.advance(3 * HOUR);
      }
      return store;
    };
    const [alone, beside] = [await live(false), await live(true)];
    expect(alone.kinds('trial').flat().length).toBeGreaterThan(10);
    expect(beside.kinds('arch').flat().length).toBeGreaterThan(10);
    expect(beside.steps.filter((s) => s.id === 'trial')).toEqual(alone.steps);
  });
});
