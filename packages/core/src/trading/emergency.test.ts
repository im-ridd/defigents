import { describe, expect, it } from 'vitest';
import {
  checkGuard,
  closingIntent,
  DEFAULT_LIQUIDATION_GUARD,
  guardFor,
  guardStep,
  InvalidGuardError,
  liquidationDistanceBps,
  loosensGuard,
  reductionSize,
  wholePosition,
  type GuardContext,
  type LiquidationGuard,
} from './emergency.ts';
import type { VenuePositionRecord } from './venue.ts';
import { BTC, BTC_PERP, d } from './trading-fixtures.test-support.ts';

const T0 = new Date('2026-12-16T10:00:00Z');
const later = (ms: number): Date => new Date(T0.getTime() + ms);

/** Opened more than 20% away from its liquidation, unless said otherwise: the thresholds hold as chosen. */
function position(
  size: string,
  liquidationPrice: string | null,
  entryPrice: string | null = size.startsWith('-') ? '80000' : '120000',
): VenuePositionRecord {
  return {
    market: BTC,
    size: d(size),
    entryPrice: entryPrice === null ? null : d(entryPrice),
    liquidationPrice: liquidationPrice === null ? null : d(liquidationPrice),
    leverage: 10,
  };
}

function context(mark: string, held: VenuePositionRecord, extra: Partial<GuardContext> = {}): GuardContext {
  const now = extra.now ?? T0;
  return {
    now,
    instrument: BTC_PERP,
    mark: { price: d(mark), at: now },
    position: held,
    lastReduceAt: null,
    reducing: false,
    ...extra,
  };
}

describe('liquidationDistanceBps', () => {
  it('measures from the mark towards the liquidation price, for longs and shorts', () => {
    expect(liquidationDistanceBps(position('0.01', '90000'), d('100000'))).toBe(1000);
    expect(liquidationDistanceBps(position('-0.01', '104000'), d('100000'))).toBe(400);
    // Rounded down: 9.999% is 999 points.
    expect(liquidationDistanceBps(position('0.01', '90001'), d('100000'))).toBe(999);
  });

  it('is 0 past the liquidation price and null without one', () => {
    expect(liquidationDistanceBps(position('0.01', '101000'), d('100000'))).toBe(0);
    expect(liquidationDistanceBps(position('0.01', null), d('100000'))).toBeNull();
    expect(liquidationDistanceBps(position('0', '90000'), d('100000'))).toBeNull();
  });
});

describe('guardFor', () => {
  const guard = DEFAULT_LIQUIDATION_GUARD;
  const thresholds = (size: string, entry: string | null, liquidation: string): number[] => {
    const { alertBps, reduceBps } = guardFor(guard, position(size, liquidation, entry));
    return [alertBps, reduceBps];
  };

  it('keeps the thresholds where the position starts far enough', () => {
    expect(thresholds('0.01', '100000', '67000')).toEqual([1000, 500]);
    expect(thresholds('0.01', '100000', '80000')).toEqual([1000, 500]);
  });

  it('comes closer with the leverage: half the starting distance, then a quarter', () => {
    // The first real long on Pacifica: 10x, 9.09% away when it opened.
    expect(thresholds('0.0004', '49373', '44884.545455')).toEqual([454, 227]);
    // About 20x, on both sides.
    expect(thresholds('0.01', '100000', '95960')).toEqual([202, 101]);
    expect(thresholds('-0.01', '100000', '104000')).toEqual([200, 100]);
  });

  it('keeps them where there is nothing to compare with', () => {
    expect(thresholds('0.01', null, '95000')).toEqual([1000, 500]);
    expect(thresholds('0.01', '100000', '101000')).toEqual([1000, 500]);
  });

  it('never widens what the user chose', () => {
    const tight = { ...guard, alertBps: 300, reduceBps: 100 };
    expect(guardFor(tight, position('0.01', '90000', '100000'))).toEqual(tight);
  });
});

describe('guardStep', () => {
  const guard = DEFAULT_LIQUIDATION_GUARD;

  it('does nothing far from the liquidation price, or without a fresh mark', () => {
    expect(guardStep(guard, context('100000', position('0.01', '85000')))).toEqual({ kind: 'clear' });
    const stale = context('100000', position('0.01', '96000'), { now: later(20_000) });
    expect(guardStep(guard, { ...stale, mark: { price: d('100000'), at: T0 } })).toEqual({ kind: 'clear' });
    expect(guardStep({ ...guard, enabled: false }, context('100000', position('0.01', '96000')))).toEqual({
      kind: 'clear',
    });
  });

  it('warns inside the alert distance', () => {
    expect(guardStep(guard, context('100000', position('0.01', '92000')))).toEqual({ kind: 'near', distanceBps: 800 });
  });

  it('leaves a new position at high leverage alone, and acts once most of its distance is gone', () => {
    const held = position('0.01', '96000', '100000');
    expect(guardStep(guard, context('100000', held))).toEqual({ kind: 'clear' });
    expect(guardStep(guard, context('97900', held))).toMatchObject({ kind: 'near', distanceBps: 194 });
    expect(guardStep(guard, context('96900', held))).toMatchObject({ kind: 'reduce', distanceBps: 92 });
  });

  it('reduces a quarter of a long with a reduce-only sell inside the reduce distance', () => {
    const step = guardStep(guard, context('100000', position('0.01', '96000')));
    expect(step).toEqual({
      kind: 'reduce',
      distanceBps: 400,
      intent: {
        venue: BTC_PERP.venue,
        market: BTC,
        side: 'sell',
        size: '0.0025',
        type: { kind: 'market', worstPrice: '97000' },
        reduceOnly: true,
        bot: null,
      },
    });
  });

  it('buys back part of a short', () => {
    const step = guardStep(guard, context('100000', position('-0.02', '103000')));
    expect(step).toMatchObject({
      kind: 'reduce',
      intent: { side: 'buy', size: '0.005', type: { worstPrice: '103000' } },
    });
  });

  it('reduces at most once every two minutes, and not while a reduction is on its way', () => {
    const held = position('0.01', '96000');
    expect(guardStep(guard, context('100000', held, { reducing: true }))).toEqual({ kind: 'near', distanceBps: 400 });
    const recent = context('100000', held, { now: later(60_000), lastReduceAt: T0 });
    expect(guardStep(guard, recent)).toEqual({ kind: 'near', distanceBps: 400 });
    const due = context('100000', held, { now: later(120_000), lastReduceAt: T0 });
    expect(guardStep(guard, due).kind).toBe('reduce');
  });
});

describe('reductionSize', () => {
  it('takes the share asked, rounded down to the lot', () => {
    expect(reductionSize(BTC_PERP, d('0.01'), 25, d('100000'))).toBe('0.0025');
    expect(reductionSize(BTC_PERP, d('-0.00999'), 25, d('100000'))).toBe('0.00249');
  });

  it('takes at least the smallest order, never more than the position', () => {
    // 25% of 0.0003 BTC is $7.5: below the $10 minimum, so 0.0001 more.
    expect(reductionSize(BTC_PERP, d('0.0003'), 25, d('100000'))).toBe('0.0001');
    expect(reductionSize(BTC_PERP, d('0.00008'), 25, d('100000'))).toBe('0.00008');
  });

  it('is null for dust below the lot', () => {
    expect(reductionSize(BTC_PERP, d('0.000001'), 25, d('100000'))).toBeNull();
    expect(wholePosition(BTC_PERP, d('-0.000001'))).toBeNull();
  });
});

describe('closingIntent', () => {
  it('closes a long with a sell that fills at most the slippage under the mark', () => {
    expect(closingIntent(BTC_PERP, d('0.01'), d('0.01'), d('100000'), 300)).toMatchObject({
      side: 'sell',
      size: '0.01',
      reduceOnly: true,
      type: { kind: 'market', worstPrice: '97000' },
    });
  });
});

describe('guard settings', () => {
  const base: LiquidationGuard = DEFAULT_LIQUIDATION_GUARD;

  it('accepts the defaults and refuses thresholds that do not hold together', () => {
    expect(() => {
      checkGuard(base);
    }).not.toThrow();
    for (const wrong of [
      { ...base, alertBps: 100 },
      { ...base, reduceBps: 1000 },
      { ...base, reduceBps: 50 },
      { ...base, reducePercent: 5 },
      { ...base, reducePercent: 25.5 },
    ]) {
      expect(() => {
        checkGuard(wrong);
      }).toThrow(InvalidGuardError);
    }
  });

  it('tells a change that protects less', () => {
    expect(loosensGuard(base, { ...base, enabled: false })).toBe(true);
    expect(loosensGuard(base, { ...base, alertBps: 800 })).toBe(true);
    expect(loosensGuard(base, { ...base, reduceBps: 300 })).toBe(true);
    expect(loosensGuard(base, { ...base, reducePercent: 10 })).toBe(true);
    expect(loosensGuard(base, { ...base, alertBps: 1500, reducePercent: 50 })).toBe(false);
    expect(loosensGuard({ ...base, enabled: false }, { ...base, alertBps: 300, reduceBps: 200 })).toBe(false);
  });
});
