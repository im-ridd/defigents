import { decimal, type PerpBook, type PerpQuote } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { PairBooks } from './book.ts';
import type { FundingVenue } from './config.ts';
import type { FundingEvent, Quotes } from './held.ts';
import { quoteKey } from './pairs.ts';
import { checkPlanPeriod, parsePointsPlanConfig, planCapital, planLeg, planReserve } from './plan-config.ts';
import { newPointsPlan, PointsPlan, type PointsPlanState } from './plan.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 24, 10, 20);
const A_YEAR = 8760;
const CONFIG = {
  kind: 'points-plan',
  campaign: 'pacifica',
  opposite: 'hyperliquid',
  volume: '2000',
  everyDays: 7,
  until: '2027-01-31',
  maxCost: '15',
};

const bookAt = (bid: string, ask: string, size = '1000'): PerpBook => ({
  bids: [{ price: decimal(bid), size: decimal(size) }],
  asks: [{ price: decimal(ask), size: decimal(size) }],
});
const both = (book: PerpBook): PairBooks => ({ short: book, long: book });
const FLAT = both(bookAt('100', '100'));

interface TestMarket {
  readonly averages: ReadonlyMap<string, number>;
  readonly quotes: Quotes;
  readonly books: ReadonlyMap<string, PairBooks>;
}

/** Coins at 100 USD on both venues: the campaign's pays each its own yearly funding, the other none. */
function marketOf(
  yearly: Readonly<Record<string, number>>,
  { campaign = 'pacifica', books = {}, spread }: MarketOptions = {},
): TestMarket {
  const coins = Object.keys(yearly);
  const quote = (venue: FundingVenue, coin: string): PerpQuote => ({
    venue,
    coin,
    mark: decimal('100'),
    funding: decimal('0'),
    volume24h: decimal('5000000'),
    ...(venue === 'arch' && spread !== undefined && { spread: decimal(spread[coin] ?? '0') }),
  });
  return {
    averages: new Map(
      coins.flatMap((coin) => [
        [quoteKey(campaign, coin), (yearly[coin] ?? 0) / A_YEAR],
        [quoteKey('hyperliquid', coin), 0],
      ]),
    ),
    quotes: new Map(
      coins.flatMap((coin) =>
        ([campaign, 'hyperliquid'] as const).map((venue) => [quoteKey(venue, coin), quote(venue, coin)] as const),
      ),
    ),
    books: new Map(coins.map((coin) => [coin, books[coin] ?? FLAT])),
  };
}
interface MarketOptions {
  readonly campaign?: 'pacifica' | 'arch';
  readonly books?: Readonly<Record<string, PairBooks>>;
  readonly spread?: Readonly<Record<string, string>>;
}

const EIGHT = marketOf({ AAA: 0.4, BBB: 0.35, CCC: 0.3, DDD: 0.25, EEE: 0.2, FFF: 0.15, GGG: 0.1, HHH: 0.05 });

function planOf(change: Partial<Record<keyof typeof CONFIG, unknown>> = {}) {
  const config = parsePointsPlanConfig({ ...CONFIG, ...change });
  const state = newPointsPlan(config, START);
  return { config, state, plan: new PointsPlan(state, config) };
}

/** What the worker does at a step, without the parts that need no pair. */
function step(plan: PointsPlan, market: TestMarket, now: number): FundingEvent[] {
  const events = plan.turn(now);
  const pairs = plan.isLookDue(now) ? plan.search(market.averages, market.quotes, now) : [];
  const { chosen, events: missing } =
    pairs.length === 0 ? { chosen: [], events: [] } : plan.choose(pairs, market.books, market.quotes, now);
  events.push(...plan.outdated(chosen.length).map((closing) => plan.close(closing, FLAT)));
  events.push(...plan.openAll(chosen, now), ...missing);
  return events;
}
const heldBy = (plan: PointsPlan): string[] => plan.book.positions.map((p) => p.coin);
const kindsOf = (events: readonly FundingEvent[]): string[] => events.map((e) => e.kind);

describe('what the operator chooses for a plan', () => {
  it.each([
    ['a venue without a campaign', { campaign: 'aster' }, 'Choose a campaign'],
    ['the campaign on both sides', { opposite: 'pacifica' }, 'Choose the venue of the other leg'],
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
    expect(state.book.accounts.pacifica?.cash).toBe('625');
    // From 24 December at 10:00 to the end of 31 January: five whole weeks and a part of the sixth.
    expect(plan.progress()).toMatchObject({ rounds: 6, round: 1, volume: '0', due: '1000', total: '12000' });
    expect(plan.progress().nextRoundAt).toBe(Date.UTC(2026, 11, 31, 10));
  });
});

describe('the pairs of a round', () => {
  it('goes short where longs pay the most, the cheapest pair first', () => {
    const { plan } = planOf();
    const found = plan.search(marketOf({ AAA: 0.1, BBB: -0.3, CCC: 0.02 }).averages, EIGHT.quotes, START);
    expect(found.map((p) => [p.coin, p.short, p.long])).toEqual([
      ['BBB', 'hyperliquid', 'pacifica'],
      ['AAA', 'pacifica', 'hyperliquid'],
      ['CCC', 'pacifica', 'hyperliquid'],
    ]);
    // Both fees, in and out, less the funding of the seven days (minus twenty minutes) to the next round.
    expect(found[0]?.cost).toBeCloseTo(0.0017 - (0.3 * (7 - 1 / 72)) / 365, 8);
  });

  it.each([
    ['an unhealthy difference', { AAA: 1.2 }, {}],
    ['a market nobody trades', { AAA: 0.3 }, { volume24h: decimal('1000') }],
    ['prices that are not the same', { AAA: 0.3 }, { mark: decimal('103') }],
  ])('leaves out %s', (_name, yearly, change) => {
    const { averages, quotes } = marketOf(yearly);
    const key = quoteKey('pacifica', 'AAA');
    const pacifica = quotes.get(key);
    if (pacifica === undefined) throw new Error('no quote');
    const { plan } = planOf();
    expect(plan.search(averages, new Map(quotes).set(key, { ...pacifica, ...change }), START)).toEqual([]);
  });

  it('judges Arch by the price its only maker quotes, not by what others traded', () => {
    const { plan } = planOf({ campaign: 'arch' });
    const market = marketOf(
      { AAA: 0.1, BBB: 0.1, CCC: 0.1 },
      { campaign: 'arch', spread: { AAA: '0.0009', BBB: '0.0002' } },
    );
    const quiet = new Map(
      [...market.quotes].map(([key, q]) => [key, q.venue === 'arch' ? { ...q, volume24h: decimal('0') } : q]),
    );
    expect(plan.search(market.averages, quiet, START).map((p) => p.coin)).toEqual(['CCC', 'BBB', 'AAA']);
    const unquoted = marketOf({ AAA: 0.1, BBB: 0.1, CCC: 0.1 }, { campaign: 'arch' }).quotes;
    expect(plan.search(market.averages, unquoted, START)).toEqual([]);
  });

  it('opens the three cheapest, which make half of the volume, and counts what closing them would cost', () => {
    const { plan, state } = planOf();
    const events = step(plan, EIGHT, START);
    expect(kindsOf(events)).toEqual(['opened', 'opened', 'opened']);
    expect(heldBy(plan)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(events[0]?.message).toBe(
      'Opened AAA, short on Pacifica and long on Hyperliquid: about -1.99 USDC for this round, with 40.0% a year of funding',
    );
    const { volume, due, spent } = plan.progress();
    expect([volume, due]).toEqual(['999.99', '1000']);
    // 0.085% of fees to go in, already paid, and as much to go out.
    expect(plan.result()).toBe('-0.8499915');
    expect(Number(spent)).toBeCloseTo(1.699983);
    expect(state.look?.pairs.map((p) => p.coin)).toHaveLength(8);
    expect(plan.isLookDue(START + DAY)).toBe(false);
  });

  it('opens only what fits in what is left to spend, says so and looks again in a day', () => {
    const wide = both(bookAt('99.9', '100.1'));
    const { plan, state } = planOf();
    const market = marketOf({ AAA: 0.05, BBB: 0.04, CCC: 0.03 }, { books: { BBB: wide, CCC: wide } });
    const events = step(plan, market, START);
    expect(kindsOf(events)).toEqual(['opened', 'skipped']);
    expect(events[1]?.message).toBe(
      'Round 1 misses 2 of its 3 pairs: the cheapest left, BBB, would cost 1.64 USDC and 0.83 are allowed',
    );
    expect(state.look?.allowed).toBeCloseTo(15 / (18 * 333.333333));
    // On the hour, whatever the minute of the step.
    expect(plan.isLookDue(START + HOUR)).toBe(false);
    expect(plan.isLookDue(Date.UTC(2026, 11, 25, 10, 1))).toBe(true);
    // Only the missing ones, and never the same coin twice.
    const later = marketOf({ AAA: 0.05, DDD: 0.04, EEE: 0.03, FFF: 0.02 });
    expect(kindsOf(step(plan, later, START + DAY))).toEqual(['opened', 'opened']);
    expect(heldBy(plan)).toEqual(['AAA', 'DDD', 'EEE']);
  });

  it('says when the order books are too thin, or there is no other coin', () => {
    const thin = both(bookAt('100', '100', '0.5'));
    const { plan, state } = planOf();
    const [event] = step(plan, marketOf({ AAA: 0.1 }, { books: { AAA: thin } }), START);
    expect(event?.message).toContain('misses 3 of its 3 pairs: the other order books are too thin');
    expect(state.look?.pairs).toMatchObject([{ coin: 'AAA', cost: null }]);
    const alone = planOf().plan;
    expect(step(alone, marketOf({ AAA: 0.1 }), START).at(-1)?.message).toContain('misses 2 of its 3 pairs: no other');
  });

  it('waits until the funding of both venues is known', () => {
    const { plan } = planOf();
    const unknown = plan.wait(new Map([[quoteKey('hyperliquid', 'AAA'), 0]]), EIGHT.quotes, START);
    expect(unknown).toMatchObject({ kind: 'skipped' });
    expect(unknown.message).toContain('has to be known for 72 hours first');
    expect(plan.wait(EIGHT.averages, EIGHT.quotes, START).message).toContain('no other coin is traded enough');
    expect(plan.isLookDue(START + HOUR)).toBe(false);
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
    expect(plan.progress()).toMatchObject({ round: 2, volume: '2999.97', due: '3000' });
    step(plan, EIGHT, START + 14 * DAY);
    expect(heldBy(plan)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(state.past).toEqual({ full: 2, partial: 0, skipped: 0 });
  });

  it('keeps its pairs through a round that finds none, and counts it as skipped', () => {
    const { plan, state } = planOf();
    step(plan, EIGHT, START);
    const none = marketOf({});
    expect(step(plan, none, START + 7 * DAY)).toEqual([]);
    expect(heldBy(plan)).toEqual(['AAA', 'BBB', 'CCC']);
    const [passed, ...next] = step(plan, EIGHT, START + 14 * DAY);
    expect(passed?.message).toBe('Round 2 passed without a pair: its 2000 USD of volume are missing');
    expect(kindsOf(next)).toEqual(['closed', 'closed', 'closed', 'opened', 'opened', 'opened']);
    expect(heldBy(plan)).toEqual(['DDD', 'EEE', 'FFF']);
    expect(state.past).toEqual({ full: 1, partial: 0, skipped: 1 });
  });

  it('opens no pair that it would close soon after', () => {
    const { plan } = planOf();
    // Until a quarter of the round is left.
    expect(plan.isLookDue(Date.UTC(2026, 11, 29, 16, 20))).toBe(true);
    expect(plan.isLookDue(Date.UTC(2026, 11, 29, 17, 20))).toBe(false);
    expect(plan.isLookDue(START + 7 * DAY - HOUR)).toBe(false);
    plan.turn(START + 7 * DAY);
    expect(plan.isLookDue(START + 7 * DAY)).toBe(true);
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
    step(plan, marketOf({ AAA: 0.1 }), START);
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
    expect(plan.close({ position, reason: 'gap' }, FLAT).kind).toBe('closed');
    expect(step(plan, EIGHT, START + DAY)).toEqual([]);
    step(plan, EIGHT, START + 7 * DAY);
    expect(heldBy(plan)).toEqual(['DDD', 'EEE', 'FFF']);
  });

  it('closes later what had no order book when its round was over, and opens what its margin leaves', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const now = START + 7 * DAY;
    plan.turn(now);
    const { chosen } = plan.choose(plan.search(EIGHT.averages, EIGHT.quotes, now), EIGHT.books, EIGHT.quotes, now);
    const [stuck, ...others] = plan.outdated(chosen.length);
    if (stuck === undefined) throw new Error('nothing to close');
    expect(plan.close(stuck, undefined).kind).toBe('error');
    for (const closing of others) plan.close(closing, FLAT);
    const events = plan.openAll(chosen, now);
    expect(kindsOf(events)).toEqual(['opened', 'opened', 'skipped']);
    expect(events[2]?.message).toContain('a venue has too little margin for it');
    expect(plan.outdated(0)).toEqual([stuck]);
    // The third pair gets its turn the day after.
    expect(plan.isLookDue(now + DAY)).toBe(true);
  });

  it('evens out the two accounts when one is short of margin for the new pairs', () => {
    const { plan, state } = planOf();
    const { pacifica, hyperliquid } = state.book.accounts;
    if (pacifica === undefined || hyperliquid === undefined) throw new Error('no accounts');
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
    step(plan, marketOf({ AAA: 0.4, BBB: 0.4, CCC: 0.4 }), START);
    expect(plan.judge(START)).toBeNull();
    // The order books got wider: closing now would cost 0.1% more on each leg.
    const wide = both(bookAt('99.9', '100.1'));
    plan.weigh(new Map(plan.book.positions.map((p) => [p.id, wide])));
    expect(Number(plan.spent())).toBeCloseTo(3.699963);
    expect(plan.judge(START + HOUR)).toBe('budget');
    plan.weigh(new Map(plan.book.positions.map((p) => [p.id, FLAT])));
    expect(plan.judge(START + 2 * HOUR)).toBe('budget');
    for (const closing of plan.everything('budget')) plan.close(closing, FLAT);
    expect(plan.finish().message).toBe('Stopped at its maximum cost: -1.7 USDC for 2000 USD of volume on Pacifica');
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
    for (const closing of plan.everything('ended')) {
      expect(plan.close(closing, FLAT).message).toContain('the plan came to its end');
    }
    expect(plan.progress()).toMatchObject({ rounds: 3, round: 3, nextRoundAt: null, volume: '5999.94', due: '6000' });
    expect(plan.finish().message).toBe('Its last day passed: -5.1 USDC for 6000 USD of volume on Pacifica');
  });

  it('says that the operator stopped it', () => {
    const { plan } = planOf();
    step(plan, EIGHT, START);
    const [event] = plan.everything('stopped').map((closing) => plan.close(closing, FLAT));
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
