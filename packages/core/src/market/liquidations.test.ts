import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { LiquidationTally, type Liquidation } from './liquidations.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 7, 10, 0, 0);
const liq = (over: Partial<Liquidation>): Liquidation => ({
  venue: 'binance',
  coin: 'BTC',
  side: 'long',
  usd: decimal('100.5'),
  atMs: T0 + 1000,
  ...over,
});

describe('liquidation tally', () => {
  it('adds the liquidations up per venue, coin, side and hour', () => {
    const tally = new LiquidationTally();
    const added = tally.add(
      [
        liq({}),
        liq({ usd: decimal('0.255') }),
        liq({ side: 'short', usd: decimal('7') }),
        liq({ venue: 'okx', usd: decimal('3') }),
      ],
      T0 + 2000,
    );
    expect(added).toBe(4);
    tally.add([liq({ atMs: T0 + HOUR + 5, usd: decimal('1') })], T0 + HOUR + 10);
    expect(tally.drain().map((f) => [f.venue, f.metric, f.subject, f.value, f.at.getTime() - T0])).toEqual([
      ['binance', 'liquidations-long', 'BTC', '100.76', 0],
      ['binance', 'liquidations-short', 'BTC', '7', 0],
      ['okx', 'liquidations-long', 'BTC', '3', 0],
      ['binance', 'liquidations-long', 'BTC', '1', HOUR],
    ]);
    expect(tally.drain()).toEqual([]);
  });

  it('leaves out liquidations replayed from long before, or from a clock far ahead', () => {
    const tally = new LiquidationTally();
    expect(tally.add([liq({ atMs: T0 - 6 * 60_000 }), liq({ atMs: T0 + 2 * 60_000 }), liq({ atMs: T0 })], T0)).toBe(1);
  });

  it('keeps the figures it could not save for the next drain', () => {
    const tally = new LiquidationTally();
    tally.add([liq({})], T0 + 2000);
    const unsaved = tally.drain();
    tally.add([liq({ usd: decimal('1') })], T0 + 3000);
    tally.restore(unsaved);
    expect(tally.drain().map((f) => f.value)).toEqual(['101.5']);
  });
});
