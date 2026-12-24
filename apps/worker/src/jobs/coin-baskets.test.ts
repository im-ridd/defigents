import { decimal } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { FakeCoinMarket, MemoryBasketStore } from '../../test/basket-fakes.ts';
import { CoinBasketRunner } from './coin-baskets.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 11, 28);
/** The step of an hour of that Monday, or of the Sunday before when negative. */
const at = (hour: number): number => MONDAY + hour * HOUR + 4 * MINUTE;

/** A basket started on the Sunday, stepped once. */
async function setup() {
  const clock = new ManualClock(at(-1));
  const market = new FakeCoinMarket();
  const store = new MemoryBasketStore();
  const runner = new CoinBasketRunner({ sources: market.sources(), store, clock });
  store.add('a');
  await runner.step();
  /** The step of an hour of that Monday; returns the kinds of its events. */
  const stepAt = async (hour: number): Promise<string[]> => {
    clock.advance(at(hour) - clock.now());
    await runner.step();
    return store.kinds();
  };
  return { clock, market, store, runner, stepAt };
}

const counted = (kinds: readonly string[], kind: string): number => kinds.filter((k) => k === kind).length;

describe('the steps of the baskets of coins', () => {
  it('reads nothing when none is open', async () => {
    const market = new FakeCoinMarket();
    const store = new MemoryBasketStore();
    const runner = new CoinBasketRunner({ sources: market.sources(), store, clock: new ManualClock(at(0)) });
    expect(await runner.step()).toBe(0);
    expect(market.reads).toEqual([]);
  });

  it('waits for Monday, ranks the coins once and holds both sides', async () => {
    const { market, store, stepAt } = await setup();
    // On the Sunday only the prices are read.
    expect(market.reads).toEqual(['quotes']);
    expect(store.steps[0]).toMatchObject({ equity: '1000', stopped: false, events: [] });
    const kinds = await stepAt(0);
    expect(counted(kinds, 'opened')).toBe(10);
    expect(kinds.at(-1)).toBe('reviewed');
    const { positions } = store.stateOf('a').account;
    const sideOf = (side: string): string[] => positions.filter((p) => p.side === side).map((p) => p.coin);
    expect(sideOf('long')).toEqual(['C00', 'C01', 'C02', 'C03', 'C04']);
    expect(sideOf('short')).toEqual(['C10', 'C11', 'C12', 'C13', 'C14']);
    // The next hour looks at the coins held, and at nothing else.
    market.reads.length = 0;
    expect(await stepAt(1)).toEqual([]);
    expect(market.count('trades')).toBe(10);
    expect(market.count('paid')).toBe(10);
    expect(market.count('candles') + market.count('signal') + market.count('books')).toBe(0);
  });

  it('reviews again the Monday after, also when the first hours were lost', async () => {
    const { store, stepAt } = await setup();
    await stepAt(0);
    expect(await stepAt(7 * 24 + 30)).toEqual(['reviewed']);
    expect(store.stateOf('a')).toMatchObject({ reviews: 2, reviewed: MONDAY + 7 * DAY });
  });

  it('waits for what Binance has not published yet, saying it once', async () => {
    const { market, store, stepAt } = await setup();
    market.published = MONDAY - 2 * HOUR;
    expect(await stepAt(0)).toEqual(['skipped']);
    expect(store.stateOf('a').account.positions).toEqual([]);
    expect(await stepAt(1)).toEqual([]);
    market.published = Number.POSITIVE_INFINITY;
    expect(counted(await stepAt(2), 'opened')).toBe(10);
  });

  it('does without the coins it cannot read, after waiting six hours', async () => {
    const { market, store, stepAt } = await setup();
    market.coins = [...market.coins, 'C15'];
    market.unreadable.add('C15');
    expect(await stepAt(0)).toEqual(['skipped']);
    expect(await stepAt(5)).toEqual([]);
    expect(counted(await stepAt(6), 'opened')).toBe(10);
    expect(store.stateOf('a').ranking).toHaveLength(15);
  });

  it.each(['candles', 'signal'] as const)('never ranks with a source down, and does not insist: %s', async (source) => {
    const { market, store, stepAt } = await setup();
    market.down.add(source);
    market.reads.length = 0;
    expect(await stepAt(8)).toEqual(['skipped']);
    expect(market.count(source)).toBe(6);
    expect(store.stateOf('a')).toMatchObject({ reviews: 0, passed: 0, reviewed: null });
  });

  it('touches nothing on a Monday with too few coins', async () => {
    const { market, store, stepAt } = await setup();
    market.coins = market.coins.slice(1);
    expect(await stepAt(0)).toEqual(['skipped']);
    expect(store.stateOf('a')).toMatchObject({ reviews: 0, passed: 1, reviewed: MONDAY });
    expect(await stepAt(1)).toEqual([]);
  });

  it('pays the funding of every hour, at the rate of now where its own could not be read', async () => {
    const { market, store, stepAt } = await setup();
    /** What the first long and the last short received so far, and the hours paid at a guess. */
    const received = (): number[] => {
      const { account, estimatedHours } = store.stateOf('a');
      return [account.positions[0]?.funding, account.positions.at(-1)?.funding, estimatedHours].map(Number);
    };
    await stepAt(0);
    expect(received()).toEqual([0, 0, 0]);
    market.paidRate = '0.001';
    await stepAt(2);
    // Two hours at 0.1% on 80 USDC: the long pays them, the short receives them.
    expect(received()).toEqual([-0.16, 0.16, 0]);
    market.down.add('paid');
    market.quotedRate = '0.002';
    await stepAt(3);
    expect(received()).toEqual([-0.32, 0.32, 10]);
  });

  it('closes what touched its stop between two steps', async () => {
    const { market, store, stepAt } = await setup();
    await stepAt(0);
    const minute = { start: at(0) + 20 * MINUTE, low: decimal('48'), high: decimal('90'), close: decimal('60') };
    market.trades.set('C00', [minute]);
    expect(await stepAt(1)).toEqual(['closed']);
    // Filled 1% under its level of 50, whatever the price is now.
    expect(store.steps.at(-1)?.events[0]?.details).toMatchObject({ coin: 'C00', reason: 'stop', at: '49.5' });
    expect(store.stateOf('a')).toMatchObject({ stops: 1 });
    expect(store.stateOf('a').account.positions).toHaveLength(9);
  });

  it('closes everything when it is stopped, trying again what could not be closed', async () => {
    const { market, store, stepAt } = await setup();
    await stepAt(0);
    store.stop('a');
    market.unreadable.add('C14');
    const kinds = await stepAt(1);
    expect([counted(kinds, 'closed'), counted(kinds, 'error'), counted(kinds, 'stopped')]).toEqual([9, 1, 0]);
    market.unreadable.clear();
    expect(await stepAt(2)).toEqual(['closed', 'stopped']);
    expect(store.steps.at(-1)?.stopped).toBe(true);
    expect(store.rows.size).toBe(0);
  });

  it('stops at once what holds nothing, without a review also on a Monday', async () => {
    const { market, store, stepAt } = await setup();
    store.stop('a');
    expect(await stepAt(0)).toEqual(['stopped']);
    expect(market.count('candles')).toBe(0);
  });

  it('leaves out the coin whose book cannot be read', async () => {
    const { market, store, stepAt } = await setup();
    market.down.add('books');
    const kinds = await stepAt(0);
    expect([counted(kinds, 'opened'), counted(kinds, 'skipped')]).toEqual([0, 10]);
    expect(store.stateOf('a')).toMatchObject({ reviews: 1 });
  });

  it('saves nothing when the venue does not answer, and pays what it missed afterwards', async () => {
    const { clock, market, store, runner, stepAt } = await setup();
    await stepAt(0);
    market.paidRate = '0.001';
    market.down.add('quotes');
    clock.advance(HOUR);
    await expect(runner.step()).rejects.toThrow('no quotes');
    expect(store.steps).toHaveLength(2);
    market.down.clear();
    await stepAt(2);
    expect(Number(store.stateOf('a').account.positions[0]?.funding)).toBeCloseTo(-0.16);
  });

  it('steps each basket on its own, one step after the other', async () => {
    const { clock, store, runner } = await setup();
    store.add('broken', { kind: 'coin-basket', capital: '1' });
    store.add('b');
    clock.advance(HOUR);
    const [first, second] = await Promise.allSettled([runner.step(), runner.step()]);
    expect([first.status, second.status]).toEqual(['rejected', 'rejected']);
    expect(store.steps.map((s) => s.id)).toEqual(['a', 'a', 'b', 'a', 'b']);
    // The second step found the Monday already reviewed.
    expect(store.steps.map((s) => s.events.length)).toEqual([0, 11, 11, 0, 0]);
  });
});
