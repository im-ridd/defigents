import { decimal, HYPERLIQUID, PACIFICA, type ChainId } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import {
  costModelSchema,
  fillPrice,
  HYPERLIQUID_BASE_COSTS,
  PACIFICA_BASE_COSTS,
  slippageBps,
  takerFee,
  venueCosts,
  withinWorst,
} from './costs.ts';
import type { BacktestCandle } from './history.ts';

const d = decimal;

/** A candle with a 2% range (100 → 102) and 400 coins traded. */
const CANDLE: BacktestCandle = {
  start: new Date(0),
  open: d('100'),
  high: d('102'),
  low: d('100'),
  close: d('101'),
  volume: d('400'),
  source: 'hyperliquid',
};

describe('the costs of a fill', () => {
  it('adds to the spread an impact growing with the square root of the share of the volume', () => {
    const costs = { ...HYPERLIQUID_BASE_COSTS, spreadBps: 2, impact: 1, stopBps: 3 };
    // 4 coins of 400: √0.01 = 0.1 of the 200 bps range = 20 bps, plus the 2 of spread.
    expect(slippageBps(costs, CANDLE, d('4'), false)).toBe(22);
    // A stop pays its extra on top.
    expect(slippageBps(costs, CANDLE, d('4'), true)).toBe(25);
    // Four times the quantity, twice the impact.
    expect(slippageBps(costs, CANDLE, d('16'), false)).toBe(42);
    // More than the candle traded counts as all of it.
    expect(slippageBps(costs, { ...CANDLE, volume: d('0') }, d('1'), false)).toBe(202);
  });

  it('fills a buy above the reference and a sell below it, within the worst price or not', () => {
    expect(fillPrice(d('100'), 'buy', 22)).toBe(d('100.22'));
    expect(fillPrice(d('100'), 'sell', 2.5)).toBe(d('99.975'));
    expect(withinWorst(d('100.22'), d('101'), 'buy')).toBe(true);
    expect(withinWorst(d('99.975'), d('99.98'), 'sell')).toBe(false);
  });

  it('has the costs of each venue bots trade on', () => {
    expect(venueCosts(HYPERLIQUID)).toBe(HYPERLIQUID_BASE_COSTS);
    expect(venueCosts(PACIFICA)).toBe(PACIFICA_BASE_COSTS);
    expect(venueCosts('venue:nowhere' as ChainId)).toBeUndefined();
    for (const costs of [HYPERLIQUID_BASE_COSTS, PACIFICA_BASE_COSTS]) {
      expect(costModelSchema.parse(costs)).toEqual(costs);
    }
  });

  it("takes Hyperliquid's base taker fee", () => {
    expect(takerFee(HYPERLIQUID_BASE_COSTS, d('0.5'), d('100000'))).toBe(d('22.5'));
  });
});
