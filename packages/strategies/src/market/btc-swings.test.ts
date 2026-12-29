import { decimal, type DailyClose } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { BTC_SWINGS, BtcSwings } from './btc-swings.ts';
import { readingsAt } from './readings.ts';

const DAY = 86_400_000;
const FIRST = Date.UTC(2020, 0, 1);
/** Closes needed before the first reading: 365 windows of 30 returns. */
const NEEDED = 395;

/** Closes whose daily moves have the size `sizeOf` gives, up or down in no order (a fixed one). */
function closes(count: number, sizeOf: (day: number) => number): DailyClose[] {
  let seed = 7;
  let price = 10_000;
  return Array.from({ length: count }, (_, i) => {
    seed = (seed * 48_271) % 2_147_483_647;
    price *= Math.exp(sizeOf(i) * (seed / 1_073_741_823 - 1));
    return { start: new Date(FIRST + i * DAY), close: decimal(price.toFixed(4)) };
  });
}

/** The rule as it is written, read again from scratch for one day. */
function byHand(days: readonly DailyClose[], last: number): number {
  const logs = days.slice(0, last + 1).map((d) => Math.log(Number(d.close)));
  const returns = logs.slice(1).map((v, i) => v - logs[i]!);
  const swings = returns.slice(29).map((_, i) => {
    const window = returns.slice(i, i + 30);
    const mean = window.reduce((a, b) => a + b, 0) / 30;
    return Math.sqrt(window.reduce((a, b) => a + (b - mean) ** 2, 0) / 29);
  });
  const usual = swings.slice(-BTC_SWINGS.usualDays).sort((a, b) => a - b);
  const half = usual.length / 2;
  const median = (usual[Math.ceil(half) - 1]! + usual[Math.floor(half)]!) / 2;
  return swings.at(-1)! / median;
}

const endOf = (day: number): number => FIRST + (day + 1) * DAY;

describe('the swings of Bitcoin', () => {
  it('are the last 30 days against the median of three years, for every length of the history', () => {
    const days = closes(1400, (i) => 0.02 + 0.015 * Math.sin(i / 90));
    const swings = new BtcSwings(days);
    for (const day of [394, 395, 700, 1123, 1124, 1125, 1250, 1399]) {
      const point = swings.at(endOf(day));
      expect(point?.at).toBe(endOf(day));
      expect(point?.ratio).toBeCloseTo(byHand(days, day), 10);
      expect(point?.state).toBe(byHand(days, day) <= 1 ? 'calm' : 'agitated');
    }
  });

  it('are calm in a quiet month and agitated in a wild one, and say since when', () => {
    const swings = new BtcSwings(closes(600, (i) => (i >= 500 && i < 540 ? 0.1 : 0.02 + 0.00001 * i)));
    const wild = swings.at(endOf(520));
    expect(wild?.state).toBe('agitated');
    const began = wild?.since ?? 0;
    expect(began).toBeLessThanOrEqual(endOf(520));
    expect(swings.at(began)?.since).toBe(began);
    expect(swings.at(endOf(545))).toMatchObject({ state: 'agitated', since: began });
  });

  it('are unknown before 395 closes, and known only at the end of a day', () => {
    const days = closes(NEEDED + 1, () => 0.02);
    const swings = new BtcSwings(days);
    expect(swings.at(endOf(NEEDED - 1) - 1)).toBeNull();
    expect(swings.at(endOf(NEEDED - 1))?.at).toBe(endOf(NEEDED - 1));
    expect(swings.at(endOf(NEEDED) - 1)?.at).toBe(endOf(NEEDED - 1));
    expect(new BtcSwings(days.slice(0, NEEDED - 1)).at(endOf(NEEDED))).toBeNull();
    expect(new BtcSwings([]).at(FIRST)).toBeNull();
  });

  it('wait one day for a late candle, not more', () => {
    const last = NEEDED + 10;
    const swings = new BtcSwings(closes(last + 1, () => 0.02));
    expect(swings.at(endOf(last) + 2 * DAY - 1)?.at).toBe(endOf(last));
    expect(swings.at(endOf(last) + 2 * DAY)).toBeNull();
  });

  it('do not change when later days come', () => {
    const days = closes(900, (i) => 0.02 + 0.01 * Math.sin(i / 50));
    const early = new BtcSwings(days.slice(0, 600));
    expect(early.at(endOf(599))).toEqual(new BtcSwings(days).at(endOf(599)));
  });

  it('reach the strategy with the regimes, null while unknown', () => {
    const btcSwings = new BtcSwings(closes(NEEDED, () => 0.02));
    const daily = { regimes: { market: [], btc: [] }, btcSwings };
    const known = btcSwings.at(endOf(NEEDED - 1))?.state;
    expect(known).toBeDefined();
    expect(readingsAt(daily, endOf(NEEDED - 1))).toEqual({ regimes: { market: null, btc: null }, btcSwings: known });
    expect(readingsAt(daily, FIRST).btcSwings).toBeNull();
  });
});
