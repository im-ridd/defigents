import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { parsePointsPlanConfig, planCapital } from './plan-config.ts';
import {
  closeAll,
  heldBy,
  kindsOf,
  marketOf,
  noFunding,
  stepOn as step,
  WIDE,
  type Fundings,
  type MarketOptions,
} from './plan-market.test-support.ts';
import { newPointsPlan, PointsPlan, pointsPlanState, type SavedPointsPlan } from './plan.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 24, 10, 20);
const CONFIG = {
  kind: 'points-plan',
  campaigns: ['pacifica', 'arch'],
  opposites: ['hyperliquid', 'extended', 'lighter'],
  volume: '2000',
  everyDays: 7,
  until: '2027-01-31',
  maxCost: '30',
};
const COINS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH', 'III', 'JJJ', 'KKK', 'LLL'];

function planOf(change: Partial<Record<keyof typeof CONFIG, unknown>> = {}) {
  const config = parsePointsPlanConfig({ ...CONFIG, ...change });
  const state = newPointsPlan(config, START);
  return { config, state, plan: new PointsPlan(state, config) };
}

const ALL = ['pacifica', 'arch', 'hyperliquid', 'extended', 'lighter'] as const;
/** Every coin on every venue, which pay nothing but what is given. */
const everywhere = (yearly: Fundings = {}, options: MarketOptions = { spread: {} }) =>
  marketOf(Object.fromEntries(ALL.map((venue) => [venue, { ...noFunding(COINS), ...yearly[venue] }])), options);
/** Arch's only maker quotes no price. */
const WITHOUT_MAKER: MarketOptions = {};
/** Lighter takes 0.2% of a leg to go in and out. */
const LIGHTER_WIDE: MarketOptions = {
  spread: {},
  books: Object.fromEntries(COINS.map((coin) => [`lighter/${coin}`, WIDE])),
};
const venuesHeld = (plan: PointsPlan): Set<string> => new Set(heldBy(plan).map((name) => name.split(' ')[1] ?? ''));
const volumesOf = (plan: PointsPlan) => plan.progress().volumes.map((v) => [v.venue, Number(v.volume).toFixed(0)]);
const cashOn = (plan: PointsPlan, venue: Parameters<PointsPlan['book']['equityOn']>[0]) =>
  Math.round(Number(plan.book.equityOn(venue)));

describe('a plan for more than one campaign', () => {
  it('holds the legs of both on the cheapest venue, with six coins that are all different there', () => {
    const { plan, state } = planOf();
    const events = step(plan, everywhere(), START);
    expect(kindsOf(events).filter((k) => k === 'opened')).toHaveLength(6);
    // Lighter takes no fees: 0.04% on Pacifica, 0.02% on Arch, in and out.
    expect(venuesHeld(plan)).toEqual(new Set(['arch/lighter', 'pacifica/lighter']));
    expect(new Set(plan.book.positions.map((p) => p.coin)).size).toBe(6);
    expect(volumesOf(plan)).toEqual([
      ['pacifica', '1000'],
      ['arch', '1000'],
    ]);
    expect(plan.progress()).toMatchObject({ due: '1000', total: '12000' });
    expect(Number(plan.spent())).toBeCloseTo(3 * 333.33 * (0.0008 + 0.0004), 2);
    expect([cashOn(plan, 'pacifica'), cashOn(plan, 'arch'), cashOn(plan, 'lighter')]).toEqual([625, 625, 1250]);
    expect(state.opened).toEqual({ pacifica: 3, arch: 3 });
    expect(new Set(plan.holding)).toEqual(new Set(['arch', 'lighter', 'pacifica']));
  });

  it('has them hold each other legs when that costs less, with half of the money', () => {
    const { plan, state } = planOf();
    const events = step(plan, everywhere({}, LIGHTER_WIDE), START);
    expect(kindsOf(events)).toEqual(['transfer', 'transfer', 'opened', 'opened', 'opened']);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/arch']));
    expect(volumesOf(plan)).toEqual([
      ['pacifica', '1000'],
      ['arch', '1000'],
    ]);
    expect(Number(state.book.aside)).toBeCloseTo(1250, 4);
    expect(state.look?.pairs[0]).toMatchObject({ short: 'pacifica', long: 'arch' });
    // 0.12% of a leg for two of them.
    expect(state.look?.pairs[0]?.cost).toBeCloseTo(0.0012);
  });

  it('leaves behind what it compared, with all the pairs it chose', () => {
    const { plan, state } = planOf();
    const everyCoin = Object.fromEntries(COINS.map((coin) => [coin, -0.01]));
    // AAA would cost 0.08 USDC less on Hyperliquid: not enough to put money there for it.
    step(plan, everywhere({ lighter: everyCoin, hyperliquid: { AAA: -0.07 } }), START);
    const pairs = state.look?.pairs ?? [];
    const namesOf = (some: typeof pairs): string[] => some.map((p) => `${p.coin} ${p.short}/${p.long}`);
    expect(new Set(namesOf(pairs.filter((p) => p.chosen)))).toEqual(new Set(heldBy(plan)));
    expect(heldBy(plan)).toContain('AAA arch/lighter');
    expect(namesOf(pairs)).not.toContain('AAA arch/hyperliquid');
    expect(namesOf(pairs)).toContain('AAA pacifica/hyperliquid');
    expect(pairs).toHaveLength(12);
  });

  it('needs no other venue than the two of the campaigns', () => {
    const { plan } = planOf({ opposites: [] });
    step(plan, everywhere(), START);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/arch']));
    expect(plan.venues).toEqual(['pacifica', 'arch']);
  });

  it('goes on with one campaign while the funding of the other is not known, and says so', () => {
    const { plan, state } = planOf();
    const market = everywhere();
    const early = { ...market, averages: new Map([...market.averages].filter(([key]) => !key.startsWith('arch/'))) };
    const events = step(plan, early, START);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/lighter']));
    expect(events.at(-1)?.message).toBe(
      'Round 1 misses 3 of its 3 pairs on Arch: the funding of both venues has to be known for 72 hours first',
    );
    expect(Number(state.book.aside)).toBeCloseTo(1250, 4);
    step(plan, market, START + DAY);
    expect(state.opened).toEqual({ pacifica: 3, arch: 3 });
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/lighter', 'arch/lighter']));
    expect(state.book.transfers.count).toBe(0);
  });

  it('waits a few hours for a venue that does not answer, then does without it for a day', () => {
    const { plan } = planOf();
    const market = everywhere();
    const silent = { ...market, quotes: new Map([...market.quotes].filter(([key]) => !key.startsWith('arch/'))) };
    for (const hours of [0, 5]) expect(step(plan, silent, START + hours * HOUR)).toEqual([]);
    const events = step(plan, silent, START + 6 * HOUR);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/lighter']));
    expect(events.at(-1)?.message).toBe('Round 1 misses 3 of its 3 pairs on Arch: its prices could not be read');
    expect(step(plan, market, START + 7 * HOUR)).toEqual([]);
    step(plan, market, START + 30 * HOUR);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/lighter', 'arch/lighter']));
  });

  it('keeps the pairs of a campaign that finds no others, and changes the ones of the other', () => {
    const { plan, state } = planOf();
    step(plan, everywhere(), START);
    const before = heldBy(plan).filter((name) => name.includes('arch'));
    const events = step(plan, everywhere({}, WITHOUT_MAKER), START + 7 * DAY);
    expect(kindsOf(events).filter((k) => k === 'closed')).toHaveLength(3);
    expect(heldBy(plan).filter((name) => name.includes('arch'))).toEqual(before);
    expect(heldBy(plan)).toHaveLength(6);
    expect(events.at(-1)?.message).toContain('misses 3 of its 3 pairs on Arch: no other coin is traded enough');
    plan.turn(START + 14 * DAY);
    expect(state.past).toEqual({ full: 1, partial: 1, skipped: 0 });
  });

  it('closes a shared pair as soon as one of its campaigns has a new one', () => {
    const { plan } = planOf();
    step(plan, everywhere({}, LIGHTER_WIDE), START);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/arch']));
    const events = step(plan, everywhere({}, WITHOUT_MAKER), START + 7 * DAY);
    expect(kindsOf(events).filter((k) => k === 'closed')).toHaveLength(3);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/lighter']));
  });

  it('names every campaign when it stops', () => {
    const { plan } = planOf();
    const market = everywhere();
    step(plan, market, START);
    closeAll(plan, plan.everything('stopped'), market);
    expect(plan.finish().message).toBe('Stopped: -1.2 USDC for a volume of 2000 USD on Pacifica and 2000 USD on Arch');
    const [passed] = planOf().plan.turn(START + 7 * DAY);
    expect(passed?.message).toBe('Round 1 passed without a pair: its volume on Pacifica and Arch is missing');
  });
});

describe('three campaigns in one plan', () => {
  const THREE = { campaigns: ['pacifica', 'arch', 'imperial'], maxCost: '45' };
  const market = (options?: MarketOptions) => {
    const two = everywhere({}, options);
    const third = marketOf({ imperial: noFunding(COINS) }, options);
    return {
      averages: new Map([...two.averages, ...third.averages]),
      quotes: new Map([...two.quotes, ...third.quotes]),
      booksOf: two.booksOf,
    };
  };

  it('makes the volume of each, at the cost of their fees', () => {
    const { plan, state, config } = planOf(THREE);
    expect(planCapital(config)).toBe('3750');
    step(plan, market(), START);
    expect(state.opened).toEqual({ pacifica: 3, arch: 3, imperial: 3 });
    expect(volumesOf(plan)).toEqual(THREE.campaigns.map((venue) => [venue, '1000']));
    expect(venuesHeld(plan)).toContain('imperial/lighter');
    // 0.04%, 0.02% and 0.01% of three legs each, going in and out.
    expect(Number(plan.spent())).toBeCloseTo(3 * 333.33 * (0.0008 + 0.0004 + 0.0002), 2);
  });

  it('holds eight of the nine legs with each other when there is no other venue', () => {
    const { plan, state } = planOf({ ...THREE, opposites: [] });
    const events = step(plan, market(), START);
    expect(plan.book.positions).toHaveLength(4);
    expect(Object.values(state.opened).reduce((sum, n) => sum + n, 0)).toBe(8);
    expect(events.at(-1)?.message).toContain('misses 1 of its 3 pairs');
  });

  it('starts with the two whose funding is known, and adds the third as soon as it is', () => {
    const { plan, state } = planOf(THREE);
    const all = market();
    const early = { ...all, averages: new Map([...all.averages].filter(([key]) => !key.startsWith('imperial/'))) };
    step(plan, early, START);
    expect(state.opened).toEqual({ pacifica: 3, arch: 3 });
    const before = heldBy(plan);
    step(plan, all, START + DAY);
    expect(state.opened).toEqual({ pacifica: 3, arch: 3, imperial: 3 });
    expect(heldBy(plan).slice(0, 6)).toEqual(before);
  });

  it('names them all when it stops', () => {
    const { plan } = planOf(THREE);
    step(plan, market(), START);
    closeAll(plan, plan.everything('stopped'), market());
    expect(plan.finish().message).toContain('2000 USD on Pacifica, 2000 USD on Arch, and 2000 USD on Imperial');
  });
});

describe('the venue of the other legs', () => {
  const ONE = { campaigns: ['pacifica'], opposites: ['hyperliquid', 'lighter'], maxCost: '15' };
  /** A venue that pays its longs so much a year on every coin. */
  const paying = (venue: 'hyperliquid' | 'lighter', rate: number): Fundings => ({
    [venue]: Object.fromEntries(COINS.map((coin) => [coin, -rate])),
  });

  it('changes when the saving pays for moving the money, not for less', () => {
    const { plan, state } = planOf(ONE);
    // 40% a year for a week is 0.77% of a leg, against the 0.09% of its fees.
    step(plan, everywhere(paying('hyperliquid', 0.4)), START);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/hyperliquid']));
    // Without that funding Lighter would save its fees: 0.90 USDC on three legs, and moving there costs 1.
    step(plan, everywhere(), START + 7 * DAY);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/hyperliquid']));
    expect(state.book.transfers.count).toBe(0);
    // With 10% a year on Lighter it saves 1.92 USDC more.
    step(plan, everywhere(paying('lighter', 0.1)), START + 14 * DAY);
    expect(venuesHeld(plan)).toEqual(new Set(['pacifica/lighter']));
    expect(state.book.transfers).toEqual({ count: 1, cost: '1' });
  });

  it('is the only one for the pairs opened together, not for the ones that follow', () => {
    const { plan, state } = planOf({ ...ONE, maxCost: '30' });
    const some = (coins: readonly string[]) => noFunding(coins);
    const market = marketOf({
      pacifica: some(['AAA', 'BBB', 'CCC']),
      lighter: some(['AAA', 'BBB']),
      hyperliquid: some(['CCC']),
    });
    const events = step(plan, market, START);
    expect(heldBy(plan)).toEqual(['AAA pacifica/lighter', 'BBB pacifica/lighter']);
    expect(events.at(-1)?.message).toBe(
      'Round 1 misses 1 of its 3 pairs on Pacifica: the cheapest left, CCC, is not worth what moving money for it costs',
    );
    step(plan, market, START + DAY);
    expect(heldBy(plan)).toEqual(['AAA pacifica/lighter', 'BBB pacifica/lighter', 'CCC pacifica/hyperliquid']);
    expect(state.opened).toEqual({ pacifica: 3 });
  });

  it('tops up the margin of a venue with the money kept aside before the others', () => {
    const { plan, state } = planOf();
    step(plan, everywhere({}, LIGHTER_WIDE), START);
    const { pacifica } = state.book.accounts;
    if (pacifica === undefined) throw new Error('no account');
    pacifica.cash = decimal('200');
    expect(plan.topUp().map((e) => e.message)).toEqual(['Put 300 USDC on Pacifica for margin']);
    expect(state.book.transfers.count).toBe(0);
  });
});

describe('the plans started with one campaign and one opposite venue', () => {
  const config = parsePointsPlanConfig({
    kind: 'points-plan',
    campaign: 'arch',
    opposite: 'lighter',
    volume: '2000',
    everyDays: 7,
    until: '2027-01-31',
    maxCost: '15',
  });
  /** As their steps saved it, before the plans could have more campaigns. */
  const saved = (change: Partial<SavedPointsPlan> = {}): SavedPointsPlan => {
    const account = { volume: '0', positionHours: '0', fees: '0', funding: '0', cash: '625' };
    const state = {
      ...newPointsPlan(config, START),
      book: {
        accounts: { arch: { ...account }, lighter: { ...account } },
        positions: [],
        nextId: 1,
        closed: { count: 0, price: '0', funding: '0', fees: '0', net: '0' },
        transfers: { count: 0, cost: '0' },
      },
      opened: 0,
      ...change,
    };
    return JSON.parse(JSON.stringify(state)) as SavedPointsPlan;
  };

  it('go on with their own terms', () => {
    expect(config).toMatchObject({ campaigns: ['arch'], opposites: ['lighter'] });
    const plan = new PointsPlan(pointsPlanState(saved(), config, START), config);
    expect(plan.result()).toBe('0');
    expect(kindsOf(step(plan, everywhere(), START + HOUR))).toEqual(['opened', 'opened', 'opened']);
    expect(venuesHeld(plan)).toEqual(new Set(['arch/lighter']));
  });

  it('remember what they opened, and the coins that rest', () => {
    const resting = { AAA: 1, BBB: 1, CCC: 0 };
    const state = pointsPlanState(saved({ opened: 2, resting }), config, START);
    expect(state.opened).toEqual({ arch: 2 });
    const plan = new PointsPlan(state, config);
    step(plan, everywhere(), START + DAY);
    expect(state.opened).toEqual({ arch: 3 });
    plan.turn(START + 7 * DAY);
    expect(state.past).toEqual({ full: 1, partial: 0, skipped: 0 });
    const coins = plan.search(everywhere().averages, everywhere().quotes, START + 7 * DAY).pairs.map((p) => p.coin);
    expect(coins).toContain('CCC');
    expect(coins).not.toContain('AAA');
  });

  it('read back what the new ones save as it is, and start when there is nothing saved', () => {
    const { state, config: two } = planOf();
    expect(pointsPlanState(state, two, START + DAY)).toEqual(state);
    expect(pointsPlanState(null, two, START)).toEqual(state);
  });
});
