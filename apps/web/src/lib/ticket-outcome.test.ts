import { describe, expect, it } from 'vitest';
import { EMPTY_EXITS, type ExitDraft, type ExitFrame, type StepDraft } from './exit-draft.ts';
import { liquidationPrice, maxTicketValue, shareOfValue, ticketOutcome, type TicketOutcome } from './ticket-outcome.ts';

const frame: ExitFrame = {
  long: true,
  from: 100_000,
  now: 100_000,
  size: 0.0015,
  rule: { kind: 'significant', figures: 5, maxDecimals: 1 },
  minNotional: 10,
};

const at = (price: string, percent = '100'): StepDraft => ({ id: price, by: 'price', typed: price, percent });

function outcomeOf(exits: Partial<ExitDraft>, change: Partial<ExitFrame> = {}): TicketOutcome | null {
  return ticketOutcome({ leverage: 3, exits: { ...EMPTY_EXITS, ...exits } }, { ...frame, ...change }, 20);
}

describe('ticket outcome (3-10b)', () => {
  it('gives the PnL of each take profit and stop share, and reward over risk', () => {
    const outcome = outcomeOf({ takeProfits: [at('103000', '50'), at('106000', '50')], stopLosses: [at('96000')] });
    expect(outcome?.takeProfits.map((s) => [s.price, s.percent])).toEqual([
      [103_000, 50],
      [106_000, 50],
    ]);
    expect(outcome?.takeProfits[0]?.pnl).toBeCloseTo(2.25);
    expect(outcome?.takeProfits[1]?.pnl).toBeCloseTo(4.5);
    expect(outcome?.stops.map((s) => s.pnl)).toEqual([expect.closeTo(-6)]);
    // 6.75 gained for 6 lost.
    expect(outcome?.riskReward?.ratio).toBeCloseTo(1.125);
  });

  it('reads a short the other way, and percents from where the order starts', () => {
    const outcome = outcomeOf(
      {
        takeProfits: [{ id: 'a', by: 'move', typed: '5', percent: '100' }],
        stopLosses: [{ id: 'b', by: 'move', typed: '2', percent: '100' }],
      },
      { long: false },
    );
    expect(outcome?.takeProfits[0]).toMatchObject({ price: 95_000, pnl: expect.closeTo(7.5) as number });
    expect(outcome?.stops[0]).toMatchObject({ price: 102_000, pnl: expect.closeTo(-3) as number });
    expect(outcome?.riskReward?.ratio).toBeCloseTo(2.5);
  });

  it('adds up more stops, and gives no reward over risk while a part has none (Agents 8-4d)', () => {
    const takeProfits = [at('106000')];
    const both = outcomeOf({ takeProfits, stopLosses: [at('98000', '50'), at('96000', '50')] });
    // 9 gained for 1.5 + 3 lost.
    expect(both?.riskReward?.ratio).toBeCloseTo(2);
    expect(outcomeOf({ takeProfits, stopLosses: [at('98000', '50')] })?.riskReward?.ratio).toBeNull();
  });

  it('has no reward over risk without both sides, and nothing without a size', () => {
    expect(outcomeOf({ stopLosses: [at('96000')] })?.riskReward?.ratio).toBeNull();
    expect(outcomeOf({})).toMatchObject({ stops: [], riskReward: null });
    expect(outcomeOf({}, { size: null })).toBeNull();
  });

  it('places the liquidation of an isolated position as Hyperliquid does', () => {
    // Maintenance 1/40: 100000 − 100000 × (1/3 − 0.025) ÷ 0.975.
    expect(liquidationPrice(true, 100_000, 3, 20)).toBeCloseTo(68_376.07, 1);
    expect(liquidationPrice(false, 100_000, 3, 20)).toBeCloseTo(130_081.3, 1);
    // A long at 1x is never liquidated.
    expect(liquidationPrice(true, 100_000, 1, 20)).toBeNull();
  });

  it('caps the largest order by the free margin at the leverage and by the platform', () => {
    expect(maxTicketValue('100', 3, '500')).toBe('297.00');
    expect(maxTicketValue('400', 5, '500')).toBe('500.00');
    expect(maxTicketValue('0', 3, '500')).toBeNull();
    // At 1% over the mark it is still worth 500 at most.
    expect(maxTicketValue('400', 5, '500', 100)).toBe('495.04');
  });

  it('cuts a share of the largest order to the cent', () => {
    expect(['25', '50', '100'].map((share) => shareOfValue('297.01', Number(share)))).toEqual([
      '74.25',
      '148.50',
      '297.01',
    ]);
  });
});
