import { describe, expect, it } from 'vitest';
import { liquidationPrice, maxTicketValue, ticketOutcome } from './ticket-outcome.ts';
import { EMPTY_EXITS, type TicketDraft } from './trade.ts';

const draft: TicketDraft = {
  side: 'buy',
  type: 'market',
  size: '0.0015',
  price: '',
  leverage: 3,
  exits: EMPTY_EXITS,
};

function withExits(over: Partial<TicketDraft['exits']>, side: TicketDraft['side'] = 'buy'): TicketDraft {
  return { ...draft, side, exits: { ...EMPTY_EXITS, ...over } };
}

describe('ticket outcome (3-10b)', () => {
  it('gives the PnL of each take profit share and of the stop, and reward over risk', () => {
    const outcome = ticketOutcome(
      withExits({
        takeProfits: [
          { id: 'a', price: '103000', percent: '50' },
          { id: 'b', price: '106000', percent: '50' },
        ],
        stopLoss: '96000',
      }),
      100_000,
      20,
    );
    expect(outcome?.takeProfits.map((s) => [s.price, s.percent])).toEqual([
      [103_000, 50],
      [106_000, 50],
    ]);
    expect(outcome?.takeProfits[0]?.pnl).toBeCloseTo(2.25);
    expect(outcome?.takeProfits[1]?.pnl).toBeCloseTo(4.5);
    expect(outcome?.stop?.pnl).toBeCloseTo(-6);
    // 6.75 gained for 6 lost.
    expect(outcome?.rewardRisk).toBeCloseTo(1.125);
  });

  it('reads a single take profit as closing everything, and a short the other way', () => {
    const outcome = ticketOutcome(
      withExits({ takeProfits: [{ id: 'a', price: '95000', percent: '30' }], stopLoss: '102000' }, 'sell'),
      100_000,
      20,
    );
    expect(outcome?.takeProfits[0]?.percent).toBe(100);
    expect(outcome?.takeProfits[0]?.pnl).toBeCloseTo(7.5);
    expect(outcome?.stop?.pnl).toBeCloseTo(-3);
    expect(outcome?.rewardRisk).toBeCloseTo(2.5);
  });

  it('has no reward over risk without both sides, and nothing without a size', () => {
    expect(ticketOutcome(withExits({ stopLoss: '96000' }), 100_000, 20)?.rewardRisk).toBeNull();
    expect(ticketOutcome(draft, 100_000, 20)?.stop).toBeNull();
    expect(ticketOutcome({ ...draft, size: '' }, 100_000, 20)).toBeNull();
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
  });
});
