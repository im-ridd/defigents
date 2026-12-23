import { decimal, type PerpBook, type PerpMinute, type PerpTape } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { limitSummary, postPair, settlePair, tapeStart, type PostedPair } from './limit.ts';

const MINUTE = 60_000;
const POSTED = Date.UTC(2026, 11, 23, 17, 0, 20);
const START = tapeStart(POSTED);
const PAIR = { coin: 'SOL', short: 'hyperliquid', long: 'pacifica' } as const;

const book = (bid: string, ask: string, size = '1000'): PerpBook => ({
  bids: [{ price: decimal(bid), size: decimal(size) }],
  asks: [{ price: decimal(ask), size: decimal(size) }],
});
const BOOKS = { short: book('99.9', '100.1'), long: book('99.9', '100.1') };

function posted(): PostedPair {
  const pair = postPair(PAIR, BOOKS, POSTED);
  if (pair === undefined) throw new Error('not posted');
  return pair;
}

/** Trades in the given minutes after the start, each from `low` to `high`. */
const tape = (...minutes: [minute: number, low: string, high: string, close?: string][]): PerpTape => ({
  from: START,
  minutes: minutes.map(([minute, low, high, close = low]): PerpMinute => ({
    start: START + minute * MINUTE,
    low: decimal(low),
    high: decimal(high),
    close: decimal(close),
  })),
});
const QUIET = tape([0, '99.9', '100.1', '100']);
/** Half the difference between bid and ask, then each leg's fees. */
const HALF = 0.001;
const MARKET = 2 * HALF + 0.00045 + 0.0004;

describe('a pair of limit orders', () => {
  it('waits at the best prices, next to what the market would cost', () => {
    expect(posted()).toMatchObject({
      short: { venue: 'hyperliquid', price: '100.1', market: '99.9', mid: 100 },
      long: { venue: 'pacifica', price: '99.9', market: '100.1', mid: 100 },
    });
    expect(postPair(PAIR, { ...BOOKS, long: book('99.9', '100.1', '1') }, POSTED)).toBeUndefined();
    expect(postPair(PAIR, { ...BOOKS, short: { bids: [], asks: [] } }, POSTED)).toBeUndefined();
  });

  it('does not fill when the trades only reach its price, and goes in at the market', () => {
    const outcome = settlePair(posted(), { short: QUIET, long: QUIET });
    expect(outcome).toMatchObject({ shortMinute: null, longMinute: null, filled: 0 });
    expect(outcome?.marketCost).toBeCloseTo(MARKET);
    expect(outcome?.limitCost).toBeCloseTo(MARKET);
  });

  it('earns the difference between bid and ask when both fill', () => {
    const outcome = settlePair(posted(), { short: tape([2, '100', '100.2']), long: tape([6, '99.8', '100']) });
    expect(outcome).toMatchObject({ shortMinute: 3, longMinute: 7, filled: 2 });
    expect(outcome?.limitCost).toBeCloseTo(-2 * HALF + 0.00015 + 0.00015);
  });

  it('takes the leg left behind at the market, at the price of then', () => {
    // The price rose 1%: the short filled on the way, the long is bought higher.
    const rose = { short: tape([0, '100', '101', '101']), long: tape([4, '101', '101']) };
    const outcome = settlePair(posted(), rose);
    expect(outcome).toMatchObject({ shortMinute: 1, longMinute: null, filled: 1 });
    expect(outcome?.limitCost).toBeCloseTo(-HALF + 0.00015 + (HALF + 0.0004 + 0.01));
    // Without trades there, the other venue tells the price.
    const silent = settlePair(posted(), { ...rose, long: tape() });
    expect(silent?.limitCost).toBeCloseTo(outcome?.limitCost ?? 0);
  });

  it('counts a fill of the other leg that came too late only as its own', () => {
    const outcome = settlePair(posted(), {
      short: tape([0, '100', '100.2', '100']),
      long: tape([3, '100', '100'], [20, '99.7', '100']),
    });
    expect(outcome).toMatchObject({ shortMinute: 1, longMinute: 21, filled: 1 });
  });

  it('watches neither the minute it is posted in nor what comes after the wait', () => {
    const early = {
      from: START,
      minutes: [{ ...tape([0, '90', '110']).minutes[0], start: START - MINUTE } as PerpMinute],
    };
    const late = tape([25, '90', '110']);
    expect(settlePair(posted(), { short: early, long: late })).toMatchObject({ filled: 0 });
  });

  it('says nothing when the trades since then are gone', () => {
    expect(settlePair(posted(), { short: QUIET, long: { ...QUIET, from: START + MINUTE } })).toBeUndefined();
  });
});

describe('what limit orders would save', () => {
  it('puts the probes together', () => {
    const outcome = (filled: 0 | 1 | 2, shortMinute: number | null, longMinute: number | null) => ({
      filled,
      shortMinute,
      longMinute,
      marketCost: 0.002,
      limitCost: filled === 2 ? 0 : 0.002,
    });
    const probes = [outcome(2, 1, 4), outcome(2, 3, 5), outcome(1, 8, null), outcome(0, null, null)];
    const summary = limitSummary(probes.map((o) => ({ posted: posted(), outcome: o })));
    expect(summary).toMatchObject({ probes: 4, both: 2, one: 1, none: 1, marketCost: 0.002, limitCost: 0.001 });
    // In and out, 26 times a year, on 80% of the capital.
    expect(summary?.yearlyGain).toBeCloseTo(0.002 * (365 / 14) * 0.8);
    expect(summary?.venues).toEqual([
      { venue: 'hyperliquid', orders: 4, filled: 3, medianMinutes: 3 },
      { venue: 'pacifica', orders: 4, filled: 2, medianMinutes: 4.5 },
    ]);
    expect(limitSummary([])).toBeNull();
  });
});
