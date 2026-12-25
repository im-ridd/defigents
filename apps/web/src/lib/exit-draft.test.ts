import { describe, expect, it } from 'vitest';
import {
  addStep,
  bpsOf,
  EMPTY_EXITS,
  emptyExits,
  exitsOf,
  hasExits,
  priceOnVenue,
  removeStep,
  stepMove,
  stepOutcome,
  stepPrice,
  typedShare,
  withoutPrices,
  type ExitDraft,
  type ExitFrame,
  type StepDraft,
} from './exit-draft.ts';

const frame: ExitFrame = {
  long: true,
  from: 100_000,
  now: 100_000,
  size: 0.002,
  rule: { kind: 'significant', figures: 5, maxDecimals: 1 },
  minNotional: 10,
};
const short: ExitFrame = { ...frame, long: false };

const at = (price: string, percent = '100'): StepDraft => ({ id: price, by: 'price', typed: price, percent });
const moved = (percent: string, share = '100'): StepDraft => ({
  id: `move-${percent}`,
  by: 'move',
  typed: percent,
  percent: share,
});

const today = new Date('2026-12-16T10:00:00Z');
const check = (change: Partial<ExitDraft>, against = frame) => exitsOf({ ...EMPTY_EXITS, ...change }, against, today);
const problem = (change: Partial<ExitDraft>, against = frame): string | undefined => {
  const result = check(change, against);
  return 'problem' in result ? result.problem : undefined;
};

describe('a step at a price or at a percent (Agents 8-4d)', () => {
  it('works the price out from the percent, on the side the exit goes', () => {
    expect(stepPrice(moved('5'), 'take-profit', frame)).toBe('105000');
    expect(stepPrice(moved('2'), 'stop', frame)).toBe('98000');
    expect(stepPrice(moved('5'), 'take-profit', short)).toBe('95000');
    expect(stepPrice(moved('2'), 'stop', short)).toBe('102000');
    // A stop past the entry: it locks a gain in.
    expect(stepPrice(moved('-1.5'), 'stop', frame)).toBe('101500');
    expect(stepPrice(at(' 104000 '), 'take-profit', frame)).toBe('104000');
    expect(['', '-', 'x', '100'].map((typed) => stepPrice(moved(typed), 'stop', frame))).toEqual(['', '', '', '']);
    expect(stepPrice(moved('5'), 'take-profit', null)).toBe('');
  });

  it('works the percent out from the price', () => {
    expect(stepMove(at('105000'), 'take-profit', frame)).toBe('5');
    expect(stepMove(at('98760'), 'stop', frame)).toBe('1.24');
    expect(stepMove(at('101500'), 'stop', frame)).toBe('-1.5');
    expect(stepMove(at('95000'), 'take-profit', short)).toBe('5');
    expect(stepMove(moved(' 1.5'), 'stop', null)).toBe('1.5');
    expect(['', 'x'].map((typed) => stepMove(at(typed), 'stop', frame))).toEqual(['', '']);
  });

  it('writes prices as the venue does', () => {
    const hyperliquid = { kind: 'significant', figures: 5, maxDecimals: 4 } as const;
    expect([98_765.43, 3412.567, 1.234567, 0.0123456].map((p) => priceOnVenue(p, hyperliquid))).toEqual([
      '98765',
      '3412.6',
      '1.2346',
      '0.0123',
    ]);
    expect(priceOnVenue(86.127, { kind: 'tick', tick: '0.01' })).toBe('86.13');
    expect(priceOnVenue(101_234.6, { kind: 'tick', tick: '1' })).toBe('101235');
    expect(priceOnVenue(1.2374, { kind: 'tick', tick: '0.0005' })).toBe('1.2375');
  });

  it('says how many coins it closes and what it gives', () => {
    expect(stepOutcome(at('105000', '50'), 'take-profit', frame)).toMatchObject({ percent: 50, coins: 0.001, pnl: 5 });
    expect(stepOutcome(at('102000'), 'stop', short)?.pnl).toBeCloseTo(-4);
    expect(stepOutcome(at('105000'), 'take-profit', { ...frame, size: null })).toMatchObject({
      coins: null,
      pnl: null,
    });
    expect(stepOutcome(at(''), 'take-profit', frame)).toBeNull();
    expect(stepOutcome(at('105000', ''), 'take-profit', frame)).toBeNull();
  });
});

describe('the steps of a position (Agents 8-4d)', () => {
  const shares = (steps: readonly StepDraft[]): string[] => steps.map((s) => s.percent);

  it('gives a new step what the others leave, or splits everything evenly', () => {
    expect(shares(addStep([at('105000')], 'b'))).toEqual(['50', '50']);
    expect(shares(addStep([at('105000', '50'), at('110000', '50')], 'c'))).toEqual(['33', '33', '34']);
    expect(shares(addStep([at('105000', '30')], 'b'))).toEqual(['30', '70']);
    expect(addStep([at('105000')], 'b')[1]).toEqual({ id: 'b', by: 'price', typed: '', percent: '50' });
  });

  it('lets the only step left close everything', () => {
    const steps = [at('1', '30'), at('2', '30'), at('3', '40')];
    expect(shares(removeStep(steps, '3'))).toEqual(['30', '30']);
    expect(shares(removeStep(removeStep(steps, '3'), '1'))).toEqual(['100']);
  });

  it('starts from the shares still open, and drops the prices of another market', () => {
    expect(shares(emptyExits(40, 100).takeProfits)).toEqual(['40']);
    expect(typedShare([at('98000', '30'), at('', '70')])).toBe(30);
    const draft: ExitDraft = {
      ...EMPTY_EXITS,
      takeProfits: [at('105000', '50'), moved('8', '50')],
      trailing: { on: true, unit: 'usdc', value: '900', activation: '101000' },
    };
    const next = withoutPrices(draft);
    expect(next.takeProfits.map((s) => s.typed)).toEqual(['', '8']);
    expect(next.trailing).toEqual({ on: true, unit: 'usdc', value: '', activation: '' });
  });
});

describe('exits as the API takes them', () => {
  it('reads percents in basis points, two decimals at most', () => {
    expect(bpsOf('1.5')).toBe(150);
    expect(bpsOf('0.25')).toBe(25);
    expect(bpsOf('0.125')).toBeNull();
    expect(bpsOf('x')).toBeNull();
  });

  it('turns the typed exits into the body', () => {
    const closeAt = '2026-12-16T12:00';
    expect(
      check({
        takeProfits: [at('105000', '40'), moved('10', '60'), at('', '0')],
        stopLosses: [at('97000', '50'), moved('5', '50')],
        trailing: { on: true, unit: 'percent', value: '1.5', activation: '102000' },
        breakeven: { on: true, percent: '1' },
        closeAt: { on: true, at: closeAt },
      }),
    ).toEqual({
      value: {
        takeProfits: [
          { price: '105000', percent: 40 },
          { price: '110000', percent: 60 },
        ],
        stopLosses: [
          { price: '97000', percent: 50 },
          { price: '95000', percent: 50 },
        ],
        trailing: { unit: 'bps', value: 150, activationPrice: '102000' },
        breakevenAfterBps: 100,
        closeAt: new Date(closeAt).toISOString(),
      },
    });
    const nothing = check({});
    expect(nothing).toEqual({ value: {} });
    expect('value' in nothing && hasExits(nothing.value)).toBe(false);
    expect(check({ trailing: { on: true, unit: 'usdc', value: '1500', activation: '' } })).toEqual({
      value: { trailing: { unit: 'price', value: '1500' } },
    });
  });

  it('takes a part of the position, also alone', () => {
    expect(check({ stopLosses: [at('95000', '50')] })).toEqual({
      value: { stopLosses: [{ price: '95000', percent: 50 }] },
    });
  });

  it('says what is wrong with them', () => {
    expect(problem({ takeProfits: [at('105000', '50'), at('110000', '60')] })).toMatch(/100% in all at most/u);
    expect(problem({ stopLosses: [at('95000', '12.5')] })).toMatch(/stop loss shares must be whole/u);
    expect(problem({ takeProfits: [at('105000')] }, short)).toMatch(/take profit must be below the price/u);
    expect(problem({ stopLosses: [at('105000')] })).toMatch(/stop loss must be below the price/u);
    expect(problem({ stopLosses: [moved('-')] })).toMatch(/valid stop loss price/u);
    expect(problem({ takeProfits: [at('105000', '4')] })).toMatch(/Each take profit must be worth at least 10/u);
    // A stop for the whole position goes however small: it closes what there is.
    expect(problem({ stopLosses: [at('95000')] }, { ...frame, size: 0.0001 })).toBeUndefined();
    expect(problem({ trailing: { on: true, unit: 'percent', value: '0.05', activation: '' } })).toMatch(/0.1%/u);
    expect(problem({ trailing: { on: true, unit: 'usdc', value: '100000', activation: '' } })).toMatch(
      /below the price/u,
    );
    expect(problem({ breakeven: { on: true, percent: '0.1' } })).toMatch(/break-even/u);
    expect(problem({ closeAt: { on: true, at: '2026-12-16T09:00' } })).toMatch(/closing time/u);
  });

  it('checks a held position against the price now, and counts percents from its entry', () => {
    const held: ExitFrame = { ...frame, from: 90_000, now: 100_000 };
    // 5% over the entry is under the price already.
    expect(problem({ takeProfits: [moved('5')] }, held)).toMatch(/above the price/u);
    expect(check({ stopLosses: [moved('-5')] }, held)).toEqual({
      value: { stopLosses: [{ price: '94500', percent: 100 }] },
    });
  });
});
