import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { quoteKey } from './pairs.ts';
import {
  checkPlanPeriod,
  parsePointsPlanConfig,
  planCapital,
  planLeg,
  planReserve,
  planVenues,
} from './plan-config.ts';
import {
  bookAt,
  both,
  closeAll,
  coinsHeldBy as heldBy,
  FLAT,
  kindsOf,
  marketOf,
  noFunding,
  stepOn as step,
  WIDE,
  type InventedMarket,
  type MarketOptions,
} from './plan-market.test-support.ts';
import { pairKey } from './plan-search.ts';
import { newPointsPlan, PointsPlan, type PointsPlanState } from './plan.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 24, 10, 20);
const CONFIG = {
  kind: 'points-plan',
  campaigns: ['pacifica'],
  opposites: ['hyperliquid'],
  volume: '2000',
  everyDays: 7,
  until: '2027-01-31',
  maxCost: '15',
};
const BOTH = new Set(['pacifica', 'hyperliquid']);

/** The campaign's venue pays on each coin its own yearly funding, the other one none. */
const against = (
  yearly: Readonly<Record<string, number>>,
  options: MarketOptions = {},
  campaign: 'pacifica' | 'arch' = 'pacifica',
): InventedMarket => marketOf({ [campaign]: yearly, hyperliquid: noFunding(Object.keys(yearly)) }, options);

const EIGHT = against({ AAA: 0.4, BBB: 0.35, CCC: 0.3, DDD: 0.25, EEE: 0.2, FFF: 0.15, GGG: 0.1, HHH: 0.05 });

function planOf(change: Partial<Record<keyof typeof CONFIG, unknown>> = {}) {
  const config = parsePointsPlanConfig({ ...CONFIG, ...change });
  const state = newPointsPlan(config, START);
  return { config, state, plan: new PointsPlan(state, config) };
}

const found = (plan: PointsPlan, { averages, quotes }: InventedMarket, now = START) =>
  plan.search(averages, quotes, now);

describe('what the operator chooses for a plan', () => {
  it.each([
    ['no campaign', { campaigns: [] }, 'Choose at least one campaign'],
    ['a venue without a campaign', { campaigns: ['aster'] }, 'Choose at least one campaign'],
    ['a campaign twice', { campaigns: ['arch', 'arch'] }, 'Choose at least one campaign'],
    [
      'a venue that cannot hold the other legs',
      { opposites: ['aster'] },
      'Choose the exchanges the opposite positions',
    ],
    ['no venue for the other legs', { opposites: [] }, 'Choose at least one exchange for the opposite positions'],
    ['a volume too small for its legs', { volume: '200' }, 'The volume goes from 300 to 100000 USD a round'],
    ['a volume that is not one', { volume: '2,000' }, 'Write the volume as a number of USD, like 2000'],
    ['no days between two rounds', { everyDays: 0 }, 'A round comes every 1 to 30 days'],
    ['part of a day', { everyDays: 1.5 }, 'Write the days between two rounds as a whole number'],
    ['a day that does not exist', { until: '2027-02-30' }, 'Choose the last day'],
    ['no cost at all', { maxCost: '0' }, 'With this volume the maximum cost goes up to 250 USDC, and is not zero'],
    ['a cost past the reserve', { maxCost: '250.01' }, 'With this volume the maximum cost goes up to 250 USDC'],
    ['a cost that is not one', { maxCost: '-15' }, 'Write the maximum cost as a number of USDC, like 15'],
    ['a trial', { kind: 'trial' }, 'This is not a points plan'],
  ])('refuses %s', (_name, change, message) => {
    expect(() => planOf(change)).toThrow(message);
    expect(() => planOf(change)).toThrow(expect.objectContaining({ code: 'INVALID_POINTS_PLAN' }));
  });

  it('wants an end that leaves the time to hold a pair, within a year', () => {
    const ending = (until: string) => () => {
      checkPlanPeriod(parsePointsPlanConfig({ ...CONFIG, until }), START);
    };
    expect(ending('2026-12-23')).toThrow('already passed');
    // A quarter of a week, at least.
    expect(ending('2026-12-25')).toThrow('too near for rounds this long');
    expect(ending('2026-12-26')).not.toThrow();
    expect(ending('2027-12-24')).not.toThrow();
    expect(ending('2027-12-26')).toThrow('within a year');
  });

  it('works out the capital, its reserve and the legs from the volume', () => {
    const { config, state, plan } = planOf();
    expect(planCapital(config)).toBe('1250');
    expect(planReserve(config)).toBe('250');
    expect(planLeg(config)).toBe('333.333333');
    // Until a pair needs it, the money is on no venue.
    expect(state.book).toMatchObject({ aside: '1250', accounts: { pacifica: { cash: '0' } } });
    expect(plan.result()).toBe('0');
    // From 24 December at 10:00 to the end of 31 January: five whole weeks and a part of the sixth.
    expect(plan.progress()).toMatchObject({ rounds: 6, round: 1, due: '1000', total: '12000' });
    expect(plan.progress().volumes).toEqual([{ venue: 'pacifica', volume: '0' }]);
    expect(plan.progress().nextRoundAt).toBe(Date.UTC(2026, 11, 31, 10));
  });

  it('tells the venues of a saved plan, none when it cannot be read', () => {
    const two = { ...CONFIG, campaigns: ['pacifica', 'arch'] };
    expect(planVenues(two)).toEqual({ campaigns: ['pacifica', 'arch'], all: ['pacifica', 'arch', 'hyperliquid'] });
    expect(planVenues({ ...CONFIG, volume: null })).toEqual({ campaigns: [], all: [] });
    expect(planVenues(null)).toEqual({ campaigns: [], all: [] });
  });
});

describe('the pairs of a round', () => {
  it('goes short where longs pay the most, and counts what holding a pair would cost', () => {
    const { plan } = planOf();
    const { pairs, lacks } = found(plan, against({ AAA: 0.1, BBB: -0.3, CCC: 0.02 }));
    expect(pairs.map((p) => [p.coin, p.short, p.long])).toEqual([
      ['AAA', 'pacifica', 'hyperliquid'],
      ['BBB', 'hyperliquid', 'pacifica'],
      ['CCC', 'pacifica', 'hyperliquid'],
    ]);
    // Both fees, in and out, less the funding of the seven days (minus twenty minutes) to the next round.
    expect(pairs[1]?.cost).toBeCloseTo(0.0017 - (0.3 * (7 - 1 / 72)) / 365, 8);
    expect(lacks.size).toBe(0);
  });

  it.each([
    ['an unhealthy difference', { AAA: 1.2 }, {}],
    ['a market nobody trades', { AAA: 0.3 }, { volume24h: decimal('1000') }],
    ['prices that are not the same', { AAA: 0.3 }, { mark: decimal('103') }],
  ])('leaves out %s', (_name, yearly, change) => {
    const market = against(yearly);
    const key = quoteKey('pacifica', 'AAA');
    const pacifica = market.quotes.get(key);
    if (pacifica === undefined) throw new Error('no quote');
    const quotes = new Map(market.quotes).set(key, { ...pacifica, ...change });
    const { pairs, lacks } = found(planOf().plan, { ...market, quotes });
    expect(pairs).toEqual([]);
    expect(lacks.get('pacifica')).toBe('none');
  });

  it('reads the order books of the five cheapest coins, and of the three most traded among the others', () => {
    const yearly = Object.fromEntries('A B C D E F G H I J'.split(' ').map((letter, i) => [letter, 0.4 - i / 100]));
    const { plan } = planOf();
    const busy = against(yearly, { volume: { A: '9000000', G: '8000000', I: '7000000', J: '6000000' } });
    expect(found(plan, busy).pairs.map((p) => p.coin)).toEqual(['A', 'B', 'C', 'D', 'E', 'G', 'I', 'J']);
  });

  it('judges Arch by the price its only maker quotes, not by what others traded', () => {
    const { plan } = planOf({ campaigns: ['arch'] });
    const yearly = { AAA: 0.1, BBB: 0.1, CCC: 0.1 };
    const market = against(yearly, { spread: { AAA: '0.0009', BBB: '0.0002' } }, 'arch');
    const quiet = [...market.quotes].map(
      ([key, q]) => [key, q.venue === 'arch' ? { ...q, volume24h: decimal('0') } : q] as const,
    );
    const costs = found(plan, { ...market, quotes: new Map(quiet) }).pairs.map((p) => p.cost);
    expect((costs[0] ?? 0) - (costs[2] ?? 0)).toBeCloseTo(0.0009);
    expect((costs[1] ?? 0) - (costs[2] ?? 0)).toBeCloseTo(0.0002);
    expect(found(plan, against(yearly, {}, 'arch')).pairs).toEqual([]);
  });

  it('opens the three cheapest, which make half of the volume, and counts what closing them would cost', () => {
    const { plan, state } = planOf();
    const events = step(plan, EIGHT, START);
    expect(kindsOf(events)).toEqual(['transfer', 'transfer', 'opened', 'opened', 'opened']);
    expect(heldBy(plan)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(events[0]?.message).toBe('Put 625 USDC on Pacifica for margin');
    expect(events[2]?.message).toBe(
      'Opened AAA, short on Pacifica and long on Hyperliquid: about -1.99 USDC for this round, with 40.0% a year of funding',
    );
    const { volumes, due, spent } = plan.progress();
    expect([volumes[0]?.volume, due]).toEqual(['999.99', '1000']);
    // 0.085% of fees to go in, already paid, and as much to go out.
    expect(plan.result()).toBe('-0.8499915');
    expect(Number(spent)).toBeCloseTo(1.699983);
    expect(state.look?.pairs.map((p) => p.coin)).toHaveLength(8);
    expect(Number(state.book.aside)).toBeCloseTo(0);
    expect(state.book.transfers).toEqual({ count: 0, cost: '0' });
    expect(plan.isLookDue(START + DAY, BOTH)).toBe(false);
  });

  it('opens only what fits in what is left to spend, says so and looks again in a day', () => {
    const { plan, state } = planOf();
    const books = { 'pacifica/BBB': WIDE, 'hyperliquid/BBB': WIDE, 'pacifica/CCC': WIDE, 'hyperliquid/CCC': WIDE };
    const events = step(plan, against({ AAA: 0.05, BBB: 0.04, CCC: 0.03 }, { books }), START);
    expect(kindsOf(events)).toEqual(['transfer', 'transfer', 'opened', 'skipped']);
    expect(events[3]?.message).toBe(
      'Round 1 misses 2 of its 3 pairs on Pacifica: the cheapest left, BBB, would cost 1.64 USDC and 0.83 are allowed',
    );
    expect(state.look?.allowed).toBeCloseTo(15 / (18 * 333.333333));
    // On the hour, whatever the minute of the step.
    expect(plan.isLookDue(START + HOUR, BOTH)).toBe(false);
    expect(plan.isLookDue(Date.UTC(2026, 11, 25, 10, 1), BOTH)).toBe(true);
    // Only the missing ones, and never the same coin twice.
    const later = against({ AAA: 0.05, DDD: 0.04, EEE: 0.03, FFF: 0.02 });
    expect(kindsOf(step(plan, later, START + DAY))).toEqual(['transfer', 'transfer', 'opened', 'opened']);
    expect(heldBy(plan)).toEqual(['AAA', 'DDD', 'EEE']);
    // Each pair came with its part of the reserve.
    expect(state.book.transfers.count).toBe(0);
  });

  it('says when the order books are too thin, or there is no other coin', () => {
    const { plan, state } = planOf();
    const thin = { 'pacifica/AAA': bookAt('100', '100', '0.5') };
    const [event] = step(plan, against({ AAA: 0.1 }, { books: thin }), START);
    expect(event?.message).toBe('Round 1 misses 3 of its 3 pairs on Pacifica: the other order books are too thin');
    expect(state.look?.pairs).toMatchObject([{ coin: 'AAA', cost: null }]);
    const alone = planOf().plan;
    expect(step(alone, against({ AAA: 0.1 }), START).at(-1)?.message).toContain(
      'misses 2 of its 3 pairs on Pacifica: no',
    );
  });

  it('waits until the funding of both venues is known', () => {
    const { plan } = planOf();
    const unknown = { ...EIGHT, averages: new Map([[quoteKey('hyperliquid', 'AAA'), 0]]) };
    const events = step(plan, unknown, START);
    expect(kindsOf(events)).toEqual(['skipped']);
    expect(events[0]?.message).toContain('has to be known for 72 hours first');
    expect(plan.isLookDue(START + HOUR, BOTH)).toBe(false);
  });

  it('waits for a venue that does not answer, and tries again at the next step without its prices', () => {
    const { plan } = planOf();
    const alone = new Set(['pacifica']);
    expect(plan.isLookDue(START, alone)).toBe(false);
    expect(plan.isLookDue(START + 5 * HOUR, alone)).toBe(false);
    expect(plan.isLookDue(START + 6 * HOUR, alone)).toBe(true);
    const later = START + 6 * HOUR;
    const quotes = new Map([...EIGHT.quotes].filter(([, q]) => q.venue === 'pacifica'));
    expect(plan.choose(found(plan, { ...EIGHT, quotes }, later), new Map(), quotes, later).events).toEqual([]);
    // Its quotes without its order books are not enough either.
    const all = found(plan, EIGHT, later);
    expect(plan.choose(all, new Map(), EIGHT.quotes, later)).toEqual({ chosen: [], events: [] });
    expect(plan.isLookDue(later, BOTH)).toBe(true);
  });
});

describe('the rounds of a plan', () => {
  it('closes its pairs for other coins, and lets the ones just held rest for a round', () => {
    const { plan, state } = planOf();
    step(plan, EIGHT, START);
    expect(step(plan, EIGHT, START + 6 * DAY)).toEqual([]);
    const second = step(plan, EIGHT, START + 7 * DAY);
    expect(kindsOf(second)).toEqual(['closed', 'closed', 'closed', 'opened', 'opened', 'opened']);
    expect(second[0]?.message).toMatch(/^Closed AAA, a new round began: -0\.57 USDC/);
    expect(heldBy(plan)).toEqual(['DDD', 'EEE', 'FFF']);
    // Half a round at the start, then a whole one.
    expect(plan.progress()).toMatchObject({ round: 2, volumes: [{ volume: '2999.97' }], due: '3000' });
    step(plan, EIGHT, START + 14 * DAY);
    expect(heldBy(plan)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(state.past).toEqual({ full: 2, partial: 0, skipped: 0 });
  });

  it('keeps its pairs through a round that finds none, and counts it as skipped', () => {
    const { plan, state } = planOf();
    step(plan, EIGHT, START);
    expect(step(plan, marketOf({}), START + 7 * DAY)).toEqual([]);
    expect(heldBy(plan)).toEqual(['AAA', 'BBB', 'CCC']);
    const [passed, ...next] = step(plan, EIGHT, START + 14 * DAY);
    expect(passed?.message).toBe('Round 2 passed without a pair: its volume on Pacifica is missing');
    expect(kindsOf(next)).toEqual(['closed', 'closed', 'closed', 'opened', 'opened', 'opened']);
    expect(heldBy(plan)).toEqual(['DDD', 'EEE', 'FFF']);
    expect(state.past).toEqual({ full: 1, partial: 0, skipped: 1 });
  });

  it('opens no pair that it would close soon after', () => {
    const { plan } = planOf();
    // Until a quarter of the round is left.
    expect(plan.isLookDue(Date.UTC(2026, 11, 29, 16, 20), BOTH)).toBe(true);
    expect(plan.isLookDue(Date.UTC(2026, 11, 29, 17, 20), BOTH)).toBe(false);
    expect(plan.isLookDue(START + 7 * DAY - HOUR, BOTH)).toBe(false);
    plan.turn(START + 7 * DAY);
    expect(plan.isLookDue(START + 7 * DAY, BOTH)).toBe(true);
  });

  it('makes no last round too short to hold its pairs: the ones before stay to the end', () => {
    // Two whole weeks, and a day and a half.
    const { plan } = planOf({ until: '2027-01-08' });
    step(plan, EIGHT, START);
    step(plan, EIGHT, START + 7 * DAY);
    expect(plan.progress()).toMatchObject({ rounds: 2, round: 2, nextRoundAt: null, total: '4000' });
    expect(step(plan, EIGHT, START + 14 * DAY)).toEqual([]);
    expect(heldBy(plan)).toEqual(['DDD', 'EEE', 'FFF']);
    expect(plan.judge(Date.UTC(2027, 0, 8, 23, 5))).toBeNull();
    expect(plan.judge(Date.UTC(2027, 0, 9, 0, 5))).toBe('ended');
    // Half a day more and there is a third one.
    expect(planOf({ until: '2027-01-09' }).plan.progress().rounds).toBe(3);
  });

  it('counts the rounds that passed while the worker was stopped', () => {
    const { plan, state } = planOf();
    step(plan, against({ AAA: 0.1 }), START);
    const events = plan.turn(START + 22 * DAY);
    expect(events.map((e) => e.details.round)).toEqual([2, 3]);
    expect(state.past).toEqual({ full: 0, partial: 1, skipped: 2 });
    expect(plan.progress().round).toBe(4);
  });

  it('does not take the place of a pair that had to be closed, nor its coin', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const [position] = plan.book.positions;
    if (position === undefined) throw new Error('not opened');
    expect(plan.close({ position, reason: 'gap' }, both(FLAT)).kind).toBe('closed');
    expect(step(plan, EIGHT, START + DAY)).toEqual([]);
    step(plan, EIGHT, START + 7 * DAY);
    expect(heldBy(plan)).toEqual(['DDD', 'EEE', 'FFF']);
  });

  it('closes later what had no order book when its round was over, and opens what its margin leaves', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const now = START + 7 * DAY;
    plan.turn(now);
    const search = found(plan, EIGHT, now);
    const books = new Map(search.pairs.map((pair) => [pairKey(pair), both(FLAT)]));
    const { chosen } = plan.choose(search, books, EIGHT.quotes, now);
    const [stuck, ...others] = plan.outdated(chosen);
    if (stuck === undefined) throw new Error('nothing to close');
    expect(plan.close(stuck, undefined).kind).toBe('error');
    closeAll(plan, others, EIGHT);
    const events = plan.openAll(chosen, now);
    expect(kindsOf(events)).toEqual(['opened', 'opened', 'skipped']);
    expect(events[2]?.message).toContain('a venue has too little margin for it');
    expect(plan.outdated([])).toEqual([stuck]);
    // The third pair gets its turn the day after.
    expect(plan.isLookDue(now + DAY, BOTH)).toBe(true);
  });

  it('evens out the two accounts when one is short of margin for the new pairs', () => {
    const { plan, state } = planOf();
    const { pacifica, hyperliquid } = state.book.accounts;
    if (pacifica === undefined || hyperliquid === undefined) throw new Error('no accounts');
    state.book.aside = decimal('0');
    pacifica.cash = decimal('425');
    hyperliquid.cash = decimal('825');
    const events = step(plan, EIGHT, START);
    expect(kindsOf(events)).toEqual(['transfer', 'opened', 'opened', 'opened']);
    expect(events[0]?.message).toBe('Moved 200 USDC from Hyperliquid to Pacifica for margin');
    expect(state.book.transfers).toEqual({ count: 1, cost: '1' });
  });
});

describe('the end of a plan', () => {
  it('stops at its maximum cost, closing included, and does not start again', () => {
    const { plan, state } = planOf({ maxCost: '2' });
    step(plan, against({ AAA: 0.4, BBB: 0.4, CCC: 0.4 }), START);
    expect(plan.judge(START)).toBeNull();
    // The order books got wider: closing now would cost 0.1% more on each leg.
    plan.weigh(new Map(plan.book.positions.map((p) => [p.id, both(WIDE)])));
    expect(Number(plan.spent())).toBeCloseTo(3.699963);
    expect(plan.judge(START + HOUR)).toBe('budget');
    plan.weigh(new Map(plan.book.positions.map((p) => [p.id, both(FLAT)])));
    expect(plan.judge(START + 2 * HOUR)).toBe('budget');
    closeAll(plan, plan.everything('budget'), EIGHT);
    expect(plan.finish().message).toBe('Stopped at its maximum cost: -1.7 USDC for a volume of 2000 USD on Pacifica');
    expect(state.exits).not.toEqual({});
    expect(plan.spent()).toBe('1.699983');
  });

  it('keeps the last cost of closing when an order book is not read', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const before = plan.spent();
    plan.weigh(new Map());
    expect(plan.spent()).toBe(before);
  });

  it('follows the prices of both venues, or of neither', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const marks = () => [...new Set(plan.book.positions.flatMap((p) => [p.short.mark, p.long.mark]))];
    const moved = [...EIGHT.quotes].map(([key, quote]) => [key, { ...quote, mark: decimal('110') }] as const);
    // With Hyperliquid not answering, a price 10% up on Pacifica alone would read as a loss of its shorts.
    plan.follow(new Map(moved.filter(([, quote]) => quote.venue === 'pacifica')));
    expect(marks()).toEqual(['100']);
    plan.follow(new Map(moved));
    expect(marks()).toEqual(['110']);
  });

  it('ends after its last day, with the whole volume made', () => {
    const { plan } = planOf({ everyDays: 2, until: '2026-12-29' });
    for (const day of [0, 2, 4]) step(plan, EIGHT, START + day * DAY);
    expect(plan.judge(Date.UTC(2026, 11, 29, 23, 5))).toBeNull();
    expect(plan.judge(Date.UTC(2026, 11, 30, 0, 5))).toBe('ended');
    for (const { message } of closeAll(plan, plan.everything('ended'), EIGHT)) {
      expect(message).toContain('the plan came to its end');
    }
    expect(plan.progress()).toMatchObject({ rounds: 3, round: 3, nextRoundAt: null, due: '6000' });
    expect(plan.progress().volumes).toEqual([{ venue: 'pacifica', volume: '5999.94' }]);
    expect(plan.finish().message).toBe('Its last day passed: -5.1 USDC for a volume of 6000 USD on Pacifica');
  });

  it('says that the operator stopped it', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const [event] = closeAll(plan, plan.everything('stopped'), EIGHT);
    expect(event?.message).toContain('the plan was stopped');
    expect(plan.finish().message).toMatch(/^Stopped: /);
  });

  it('goes on from its saved state', () => {
    const { plan, state, config } = planOf();
    step(plan, EIGHT, START);
    const restored = new PointsPlan(JSON.parse(JSON.stringify(state)) as PointsPlanState, config);
    const later = START + 7 * DAY;
    expect(step(restored, EIGHT, later)).toEqual(step(plan, EIGHT, later));
    expect(restored.progress()).toEqual(plan.progress());
  });
});
