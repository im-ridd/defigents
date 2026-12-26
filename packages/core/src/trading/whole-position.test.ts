import { describe, expect, it } from 'vitest';
import { InvalidOrderError, type ExitInput } from './exit-plan.ts';
import { buildTicket, type TicketInput } from './ticket.ts';
import { BTC_PERP, d } from './trading-fixtures.test-support.ts';
import { HYPERLIQUID_VENUE, IMPERIAL_VENUE } from './trading-venue.ts';
import { checkWholeClose, checkWholeTicket } from './whole-position.ts';

const MARK = d('100000');
const ticket = (input: Partial<TicketInput>) =>
  buildTicket(BTC_PERP, MARK, { side: 'buy', size: d('0.002'), kind: 'market', reduceOnly: false, ...input });
const steps = (...percents: number[]): ExitInput => ({
  takeProfits: percents.map((percent, i) => ({ price: d(String(110_000 + i * 1000)), percent })),
});

describe('venues where a position is closed whole', () => {
  it('takes one take profit and one stop for all of it, and the exits the engine keeps', () => {
    const exits: ExitInput = {
      ...steps(100),
      stopLosses: [{ price: d('90000'), percent: 100 }],
      trailing: { distance: { unit: 'bps', value: 200 } },
    };
    expect(() => {
      checkWholeTicket(IMPERIAL_VENUE, ticket(exits));
    }).not.toThrow();
  });

  it.each([steps(50), steps(50, 50)])('refuses exits for a share of it', (exits) => {
    expect(() => {
      checkWholeTicket(IMPERIAL_VENUE, ticket(exits));
    }).toThrow(/closes the whole position/u);
    expect(() => {
      checkWholeTicket(HYPERLIQUID_VENUE, ticket(exits));
    }).not.toThrow();
  });

  it('refuses post-only orders', () => {
    const limit = ticket({ kind: 'limit', limitPrice: d('99000'), postOnly: true });
    expect(() => {
      checkWholeTicket(IMPERIAL_VENUE, limit);
    }).toThrow(InvalidOrderError);
  });

  it('closes all of it at the market, and nothing else', () => {
    const close =
      (input: Parameters<typeof checkWholeClose>[1], venue = IMPERIAL_VENUE) =>
      (): void => {
        checkWholeClose(venue, input);
      };
    expect(close({})).not.toThrow();
    expect(close({ percent: 50 })).toThrow(/closed whole/u);
    expect(close({ limitPrice: MARK })).toThrow(/take profit/u);
    expect(close({ percent: 50, limitPrice: MARK }, HYPERLIQUID_VENUE)).not.toThrow();
  });
});
