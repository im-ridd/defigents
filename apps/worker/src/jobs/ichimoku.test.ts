import { decimal } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { FakeCoinMarket, MemoryIchimokuStore } from '../../test/basket-fakes.ts';
import { IchimokuRunner } from './ichimoku.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.UTC(2027, 0, 11);
/** The step of an hour of that day, or of the day before when negative. */
const at = (hour: number): number => MIDNIGHT + hour * HOUR + 8 * MINUTE;

/** Flat until `turn` days before, then up or down by one a day. */
const turnedAt = (turn: number, step: number) => (ago: number) => (ago >= turn ? 200 : 200 + (turn - ago) * step);
/** The Tenkan leaves the Kijun when its nine days are all of the turn: then all the conditions are met. */
const NEW = 9;

/** Started the evening before, stepped once: it lists the coins and, that late, opens nothing. */
async function setup() {
  const clock = new ManualClock(at(-1));
  const market = new FakeCoinMarket();
  const store = new MemoryIchimokuStore();
  const runner = new IchimokuRunner({ sources: market.sources(), store, clock });
  store.add('a');
  await runner.step();
  /** The step of an hour of that day; returns the kinds of its events. */
  const stepAt = async (hour: number): Promise<string[]> => {
    clock.advance(at(hour) - clock.now());
    await runner.step();
    return store.kinds();
  };
  const held = () => store.stateOf('a').account.positions.map((p) => `${p.coin} ${p.side}`);
  /** C00 starts to rise and C01 to fall: both are new signals that night. */
  const signals = (): void => {
    market.closes.set('C00', turnedAt(NEW, 1));
    market.closes.set('C01', turnedAt(NEW, -1));
  };
  return { market, store, runner, clock, stepAt, held, signals };
}

describe('the steps of Ichimoku on many coins', () => {
  it('reads nothing when none is open', async () => {
    const market = new FakeCoinMarket();
    const store = new MemoryIchimokuStore();
    const runner = new IchimokuRunner({ sources: market.sources(), store, clock: new ManualClock(at(0)) });
    expect(await runner.step()).toBe(0);
    expect(market.reads).toEqual([]);
  });

  it('lists the coins at once, and opens nothing so late in the day', async () => {
    const { store, held } = await setup();
    expect(store.kinds()).toEqual(['reviewed']);
    expect(store.stateOf('a').coins).toHaveLength(15);
    expect(store.stateOf('a').tradingSince).toBeNull();
    expect(held()).toEqual([]);
  });

  it('opens the new signals after midnight, once, and then looks only at what it holds', async () => {
    const { market, store, stepAt, held, signals } = await setup();
    signals();
    expect(await stepAt(0)).toEqual(['opened', 'opened', 'reviewed']);
    expect(held()).toEqual(['C00 long', 'C01 short']);
    market.reads.length = 0;
    expect(await stepAt(1)).toEqual([]);
    expect([market.count('trades'), market.count('paid'), market.count('candles')]).toEqual([2, 2, 0]);
    expect(store.stateOf('a')).toMatchObject({ reviews: 2, reviewed: MIDNIGHT });
  });

  it('closes the night after what ended its day beyond the Kijun, and keeps the rest', async () => {
    const { market, stepAt, held, signals } = await setup();
    signals();
    await stepAt(0);
    market.closes.set('C00', (ago) => (ago === 0 ? 190 : turnedAt(NEW + 1, 1)(ago)));
    market.closes.set('C01', turnedAt(NEW + 1, -1));
    expect(await stepAt(24)).toEqual(['closed', 'reviewed']);
    expect(held()).toEqual(['C01 short']);
  });

  it('waits two hours for a coin it cannot read, then does without it', async () => {
    const { market, store, stepAt, held, signals } = await setup();
    signals();
    market.unreadable.add('C05');
    expect(await stepAt(0)).toEqual(['skipped']);
    expect(await stepAt(1)).toEqual([]);
    expect(await stepAt(2)).toEqual(['opened', 'opened', 'reviewed']);
    expect(held()).toEqual(['C00 long', 'C01 short']);
    expect(store.stateOf('a').coins).toHaveLength(14);
  });

  it('never judges with the source down, does not insist, and that night opens nothing', async () => {
    const { market, store, stepAt, held, signals } = await setup();
    signals();
    market.down.add('candles');
    market.reads.length = 0;
    expect(await stepAt(3)).toEqual(['skipped']);
    expect(market.count('candles')).toBe(6);
    market.down.clear();
    expect(await stepAt(7)).toEqual(['reviewed']);
    expect(held()).toEqual([]);
    expect(store.stateOf('a').reviewed).toBe(MIDNIGHT);
  });

  it('looks at the candles of what it holds even when hardly anybody trades it any more', async () => {
    const { market, stepAt, held, signals } = await setup();
    signals();
    await stepAt(0);
    market.volumes.set('C01', '1000');
    market.volumes.set('C02', '1000');
    market.reads.length = 0;
    market.closes.set('C01', turnedAt(NEW + 1, 1));
    await stepAt(24);
    expect(market.reads).toContain('candles C01');
    expect(market.reads).not.toContain('candles C02');
    expect(held()).not.toContain('C01 short');
  });

  it('closes what touched its safety stop between two steps', async () => {
    const { market, store, stepAt, held, signals } = await setup();
    signals();
    await stepAt(0);
    const minute = { start: at(0) + 20 * MINUTE, low: decimal('1'), high: decimal('100'), close: decimal('90') };
    market.trades.set('C00', [minute]);
    expect(await stepAt(1)).toEqual(['closed']);
    expect(store.steps.at(-1)?.events[0]?.details).toMatchObject({ coin: 'C00', reason: 'stop' });
    expect(held()).toEqual(['C01 short']);
  });

  it('closes everything when it is stopped, trying again what could not be closed', async () => {
    const { market, store, stepAt, signals } = await setup();
    signals();
    await stepAt(0);
    store.stop('a');
    market.unreadable.add('C01');
    expect(await stepAt(1)).toEqual(['closed', 'error']);
    market.unreadable.clear();
    expect(await stepAt(2)).toEqual(['closed', 'stopped']);
    expect(store.rows.size).toBe(0);
  });

  it('saves nothing when the venue does not answer, and steps each trial on its own', async () => {
    const { market, store, runner, clock } = await setup();
    store.add('broken', { kind: 'ichimoku', capital: '1' });
    store.add('b');
    clock.advance(HOUR);
    await expect(runner.step()).rejects.toThrow('The capital goes from 1000 to 5000 USDC');
    expect(store.steps.map((s) => s.id)).toEqual(['a', 'a', 'b']);
    market.down.add('quotes');
    await expect(runner.step()).rejects.toThrow('no quotes');
    expect(store.steps).toHaveLength(3);
  });

  it('is of a day at most: the review of the next one is made even if this one never was', async () => {
    const { market, store, stepAt } = await setup();
    market.down.add('candles');
    await stepAt(0);
    market.down.clear();
    await stepAt(DAY / HOUR);
    expect(store.stateOf('a').reviewed).toBe(MIDNIGHT + DAY);
  });
});
