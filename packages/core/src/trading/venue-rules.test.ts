import { describe, expect, it } from 'vitest';
import { InvalidOrderError } from './exit-plan.ts';
import { buildTicket } from './ticket.ts';
import { BTC_PERP, d } from './trading-fixtures.test-support.ts';
import { ARCH_VENUE, HYPERLIQUID_VENUE, IMPERIAL_VENUE } from './trading-venue.ts';
import { checkVenueClose, checkVenueTicket, exitsOnVenue, opensAgainst } from './venue-rules.ts';

const MARK = d('100000');
const limit = (postOnly: boolean) =>
  buildTicket(BTC_PERP, MARK, {
    side: 'buy',
    size: d('0.002'),
    kind: 'limit',
    limitPrice: d('99000'),
    postOnly,
    reduceOnly: false,
  });

describe('what a venue does not take', () => {
  it('refuses post-only orders where a limit only opens', () => {
    const check = (postOnly: boolean, venue = IMPERIAL_VENUE) => {
      return (): void => {
        checkVenueTicket(venue, limit(postOnly));
      };
    };
    expect(check(true)).toThrow(InvalidOrderError);
    expect(check(false)).not.toThrow();
    expect(check(true, HYPERLIQUID_VENUE)).not.toThrow();
  });

  it('closes any share at the market, and none at a limit there', () => {
    const check = (input: Parameters<typeof checkVenueClose>[1], venue = IMPERIAL_VENUE) => {
      return (): void => {
        checkVenueClose(venue, input);
      };
    };
    expect(check({})).not.toThrow();
    expect(check({ percent: 50 })).not.toThrow();
    expect(check({ limitPrice: MARK })).toThrow(/take profit/u);
    expect(check({ percent: 50, limitPrice: MARK }, HYPERLIQUID_VENUE)).not.toThrow();
  });

  it('tells an order that would open a second position, not one that adds to it', () => {
    expect(opensAgainst(IMPERIAL_VENUE, 'sell', ['buy'])).toBe(true);
    expect(opensAgainst(IMPERIAL_VENUE, 'buy', ['buy', 'buy'])).toBe(false);
    expect(opensAgainst(IMPERIAL_VENUE, 'buy', [])).toBe(false);
    expect(opensAgainst(HYPERLIQUID_VENUE, 'sell', ['buy'])).toBe(false);
  });

  it('sends the exits after an order at market where only a limit takes them with it', () => {
    const withStop = (kind: 'market' | 'limit') =>
      buildTicket(BTC_PERP, MARK, {
        side: 'buy',
        size: d('0.002'),
        kind,
        limitPrice: d('99000'),
        reduceOnly: false,
        stopLosses: [{ price: d('90000'), percent: 100 }],
      });
    const together = (kind: 'market' | 'limit', venue = ARCH_VENUE) =>
      exitsOnVenue(venue, withStop(kind)).map((exit) => exit.withEntry);
    expect(together('market')).toEqual([false]);
    expect(together('limit')).toEqual([true]);
    expect(together('market', HYPERLIQUID_VENUE)).toEqual([true]);
  });
});
