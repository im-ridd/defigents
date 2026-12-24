import {
  decimal,
  manageExit,
  NEW_MANAGED_STATE,
  type DecimalString,
  type ManagedState,
  type OrderIntent,
  type TrailDistance,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { pointCandle } from '../paper/paper-book.ts';
import type { PositionSide } from '../strategy/events.ts';
import { BTC_PERP, d } from '../strategy/strategy-fixtures.test-support.ts';
import { afterCandle, exitSideOf, protectiveStop, setTrailDistance, type SimPosition } from './position.ts';

const MINUTE = 60_000;
const price = (value: number): TrailDistance => ({ unit: 'price', value: d(String(value)) });

interface Trailed extends SimPosition {
  readonly trailing: NonNullable<SimPosition['trailing']>;
}

function position(side: PositionSide, stop: string, trailing: Partial<Trailed['trailing']> = {}): Trailed {
  return {
    side,
    leverage: 3,
    entryPrice: d('50000'),
    openedAt: 0,
    phase: 'unknown',
    initialSize: d('0.01'),
    size: d('0.01'),
    gross: d('0'),
    fees: d('0'),
    funding: d('0'),
    exitValue: d('0'),
    stop: d(stop),
    takeProfits: [],
    trailing: { distance: price(2000), activation: null, best: null, ...trailing },
    breakeven: null,
    closeAt: null,
    liquidation: d('34000'),
  };
}

const see = (held: SimPosition, mark: DecimalString): void => {
  afterCandle(held, pointCandle(mark, 0, d('10')), BTC_PERP);
};
const stopOf = (held: SimPosition) => protectiveStop(held, BTC_PERP);

describe('the trailing stop of a simulated position', () => {
  it('stays where it is when the distance grows, and moves when it shrinks', () => {
    const held = position('long', '48000');
    see(held, d('52000'));
    expect(stopOf(held)).toEqual({ price: '50000', reason: 'trailing' });
    setTrailDistance(held, held.trailing, price(2600), BTC_PERP);
    expect(stopOf(held)).toEqual({ price: '50000', reason: 'trailing' });
    // The wider distance counts from there on: 52500 asks for 49900, 53000 for 50400.
    see(held, d('52500'));
    expect(stopOf(held)?.price).toBe('50000');
    see(held, d('53000'));
    expect(stopOf(held)?.price).toBe('50400');
    setTrailDistance(held, held.trailing, price(1500), BTC_PERP);
    expect(stopOf(held)?.price).toBe('51500');
  });

  it('mirrors it for a short', () => {
    const held = position('short', '52000');
    see(held, d('48000'));
    setTrailDistance(held, held.trailing, price(2600), BTC_PERP);
    expect(stopOf(held)).toEqual({ price: '50000', reason: 'trailing' });
    see(held, d('47000'));
    expect(stopOf(held)?.price).toBe('49600');
  });

  it('gives a position saved without its stop the one it had, and keeps it from there on', () => {
    const held = position('long', '46964', { best: d('49945'), distance: price(2727.8) });
    expect(stopOf(held)?.price).toBe('47218');
    setTrailDistance(held, held.trailing, price(3000), BTC_PERP);
    expect(stopOf(held)).toEqual({ price: '47218', reason: 'trailing' });
  });

  it.each(['long', 'short'] as const)('puts the stop of a %s where the live exit does, price by price', (side) => {
    const up = side === 'long' ? 1 : -1;
    const held = position(side, side === 'long' ? '40000' : '60000');
    const exit: OrderIntent = {
      venue: BTC_PERP.venue,
      market: BTC_PERP.market,
      side: exitSideOf(side),
      size: held.size,
      type: { kind: 'trailing', distance: held.trailing.distance, activationPrice: null },
      reduceOnly: true,
      bot: null,
    };
    let live: ManagedState = NEW_MANAGED_STATE;
    /** A round of the live engine at a price: it moves the stop on the venue, or leaves it. */
    const round = (mark: DecimalString, at: number): void => {
      const now = new Date(at);
      const step = manageExit(exit, live, {
        now,
        instrument: BTC_PERP,
        mark: { price: mark, at: now },
        position: side === 'long' ? held.size : d('-0.01'),
        entryPrice: held.entryPrice,
        remaining: held.size,
        carrier: live.stop === null ? null : { id: 'stop', triggerPrice: live.stop },
      });
      if (step.kind === 'give-up') throw new Error(step.reason);
      live = step.state;
    };
    const seen = new Set<string>();
    let mark = d('50000');
    for (let i = 0; i < 400; i += 1) {
      if (i > 0 && i % 10 === 0) {
        // The distance breathes with the volatility: the live engine applies it at its next round.
        const distance = price(Math.round(2000 + 700 * Math.sin(i / 25)));
        setTrailDistance(held, held.trailing, distance, BTC_PERP);
        live = { ...live, distance };
        round(mark, i * MINUTE);
      }
      // A rising wave with small and large steps (falling for a short).
      mark = decimal((50_000 + up * (i * 12 + 900 * Math.sin(i / 9) + 40 * Math.sin(i * 1.7))).toFixed(1));
      see(held, mark);
      round(mark, i * MINUTE + MINUTE / 2);
      expect(held.trailing.stop, `at step ${String(i)}`).toBe(live.stop);
      seen.add(String(live.stop));
    }
    expect(seen.size).toBeGreaterThan(20);
  });
});
