import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { closedCandles, MARKET_CANDLE_MS, type MarketCandle } from './market-candles.ts';

const candle = (start: number): MarketCandle => {
  const p = decimal('1');
  return { start: new Date(start), open: p, high: p, low: p, close: p, volume: p };
};

describe('market candles', () => {
  it('keeps the candles closed at a moment, not the open one', () => {
    const step = MARKET_CANDLE_MS['1h'];
    const candles = [candle(0), candle(step), candle(2 * step)];
    expect(closedCandles(candles, '1h', 2 * step).map((c) => c.start.getTime())).toEqual([0, step]);
    expect(closedCandles(candles, '1h', 3 * step)).toHaveLength(3);
    expect(MARKET_CANDLE_MS['1d']).toBe(6 * MARKET_CANDLE_MS['4h']);
  });
});
