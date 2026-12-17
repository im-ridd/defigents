import type { OrderIntent } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { parseBotParams } from '../definition/params.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { BTC_PERP, crossDefinition, d } from '../strategy/strategy-fixtures.test-support.ts';
import { botMandate, mandateNotice, mandateRefusal, type MandateUse } from './mandate.ts';

const NOW = new Date('2026-12-17T12:00:00Z');
const DAY = 86_400_000;

function params(sides: 'long' | 'short' | 'both') {
  const { definition } = compileStrategy(crossDefinition());
  return parseBotParams(definition, { market: 'BTC', budget: '200', sides });
}

function mandate(sides: 'long' | 'short' | 'both' = 'both') {
  return botMandate({
    id: 'm-1',
    instrument: BTC_PERP,
    mark: d('100000'),
    params: params(sides),
    leverage: 3,
    now: NOW,
  });
}

function entry(side: 'buy' | 'sell', worst: string, size = '0.001'): OrderIntent {
  return {
    venue: BTC_PERP.venue,
    market: BTC_PERP.market,
    side,
    size: d(size),
    type: { kind: 'market', worstPrice: d(worst) },
    reduceOnly: false,
    bot: 'bot-1',
  };
}

describe("a live bot's mandate (Agents 4-7)", () => {
  it('covers its market within ±50%, its sides, the budget times the leverage per order, 30 turns, 30 days', () => {
    expect(mandate()).toMatchObject({
      kind: 'orders',
      markets: [{ asset: BTC_PERP.market, venueRef: '0', maxBuyPrice: '150000', minSellPrice: '50000' }],
      sides: ['buy', 'sell'],
      maxOrderNotional: '600',
      maxTotalNotional: '18000',
      maxLeverage: 3,
      crossMargin: false,
      reduceOnly: false,
      expiresAt: new Date(NOW.getTime() + 30 * DAY),
    });
    expect(mandate('long')).toMatchObject({ sides: ['buy'], markets: [{ minSellPrice: null }] });
    expect(mandate('short')).toMatchObject({ sides: ['sell'], markets: [{ maxBuyPrice: null }] });
  });

  it('refuses an entry outside its band, side, size, total or time', () => {
    const use: MandateUse = { mandate: mandate('long'), used: d('0') };
    expect(mandateRefusal(use, entry('buy', '101000'), NOW)).toBeNull();
    expect(mandateRefusal(use, entry('buy', '151000'), NOW)).toMatch(/band/);
    expect(mandateRefusal(use, entry('sell', '99000'), NOW)).toMatch(/sell entries/);
    expect(mandateRefusal(use, entry('buy', '100000', '0.007'), NOW)).toMatch(/larger/);
    expect(mandateRefusal({ ...use, used: d('17950') }, entry('buy', '100000'), NOW)).toMatch(/used up/);
    expect(mandateRefusal(use, entry('buy', '100000'), new Date(NOW.getTime() + 30 * DAY))).toMatch(/expired/);
    const both: MandateUse = { mandate: mandate('both'), used: d('0') };
    expect(mandateRefusal(both, entry('sell', '49000'), NOW)).toMatch(/band/);
  });

  it('says when to renew: expired, within a week, out of its band, its total nearly used', () => {
    const use: MandateUse = { mandate: mandate(), used: d('0') };
    expect(mandateNotice(use, d('100000'), NOW)).toBeNull();
    expect(mandateNotice(use, d('100000'), new Date(NOW.getTime() + 24 * DAY))).toBe('expiring');
    expect(mandateNotice(use, d('100000'), new Date(NOW.getTime() + 30 * DAY))).toBe('expired');
    expect(mandateNotice(use, d('150000'), NOW)).toBe('band');
    expect(mandateNotice(use, d('49999'), NOW)).toBe('band');
    expect(mandateNotice({ ...use, used: d('17500') }, d('100000'), NOW)).toBe('total');
  });
});
