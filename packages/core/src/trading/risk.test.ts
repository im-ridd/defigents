import { describe, expect, it } from 'vitest';
import { riskRefusals, riskRefusalText, shiftedByBps, type RiskContext, type RiskLimits } from './risk.ts';
import { BTC_PERP, d, limitBuy } from './trading-fixtures.test-support.ts';

const now = new Date(Date.UTC(2026, 11, 15, 12));

const limits: RiskLimits = {
  maxOrderNotional: d('1000'),
  maxMarketExposure: d('2000'),
  maxLeverage: 3,
  maxDailyLoss: d('100'),
  maxTotalLoss: d('300'),
  maxOrdersPerMinute: 10,
  priceBandBps: 100,
  maxDataAgeMs: 5000,
  minLiquidationDistanceBps: 1000,
};

const context: RiskContext = {
  now,
  instrument: BTC_PERP,
  mark: { price: d('100000'), at: new Date(now.getTime() - 1000) },
  position: d('0'),
  accountExposure: d('0'),
  equity: d('1000'),
  resultToday: d('0'),
  resultTotal: d('0'),
  ordersLastMinute: 0,
  liquidationAfter: null,
};

const order = limitBuy('0.005', '100000');

describe('risk engine', () => {
  it('says each refusal in words, for the user', () => {
    expect(riskRefusalText(['leverage'])).toBe(
      'the account has not enough margin for this order: make it smaller or add funds',
    );
    expect(riskRefusalText(['order-rate', 'stale-data'])).toBe(
      'too many orders in the last minute; the price is out of date, try again in a moment',
    );
  });

  it('lets a sound order through', () => {
    expect(riskRefusals(order, context, limits)).toEqual([]);
  });

  it('shifts prices by basis points exactly', () => {
    expect(shiftedByBps(d('100000'), 100, 1)).toBe('101000');
    expect(shiftedByBps(d('100000'), 25, -1)).toBe('99750');
  });

  it('refuses orders on no price or a stale one', () => {
    expect(riskRefusals(order, { ...context, mark: null }, limits)).toEqual(['no-price']);
    const stale = { price: d('100000'), at: new Date(now.getTime() - 6000) };
    expect(riskRefusals(order, { ...context, mark: stale }, limits)).toEqual(['stale-data']);
  });

  it('refuses orders the venue would not take as written', () => {
    expect(riskRefusals(limitBuy('0.000015', '100000'), context, limits)).toContain('invalid-size');
    expect(riskRefusals(limitBuy('0.005', '100000.5'), context, limits)).toContain('invalid-price');
    expect(riskRefusals(limitBuy('0.00005', '100000'), context, limits)).toEqual(['below-min-notional']);
  });

  it('holds size, exposure and leverage within the limits', () => {
    expect(riskRefusals(limitBuy('0.011', '100000'), context, limits)).toEqual(['order-too-large']);
    const holding = { ...context, position: d('0.016'), accountExposure: d('1600') };
    expect(riskRefusals(order, holding, limits)).toEqual(['market-exposure']);
    expect(riskRefusals(order, { ...context, accountExposure: d('2600') }, limits)).toEqual(['leverage']);
    const tightVenue = { ...context, instrument: { ...BTC_PERP, maxLeverage: 1 }, accountExposure: d('600') };
    expect(riskRefusals(order, tightVenue, limits)).toEqual(['leverage']);
  });

  it('stops new risk after the losses allowed and past the order rate', () => {
    expect(riskRefusals(order, { ...context, resultToday: d('-100') }, limits)).toEqual(['daily-loss']);
    expect(riskRefusals(order, { ...context, resultTotal: d('-301') }, limits)).toEqual(['total-loss']);
    expect(riskRefusals(order, { ...context, ordersLastMinute: 10 }, limits)).toEqual(['order-rate']);
  });

  it('keeps prices within the band on the side that costs', () => {
    expect(riskRefusals(limitBuy('0.005', '101001'), context, limits)).toEqual(['price-band']);
    expect(riskRefusals(limitBuy('0.005', '90000'), context, limits)).toEqual([]);
    const sell = limitBuy('0.005', '98999', { side: 'sell' });
    expect(riskRefusals(sell, context, limits)).toEqual(['price-band']);
    const stop = limitBuy('0.005', '0', {
      side: 'sell',
      type: { kind: 'trigger', trigger: 'stop', triggerPrice: d('90000'), worstPrice: d('89200') },
    });
    expect(riskRefusals(stop, context, limits)).toEqual([]);
  });

  it('refuses an order that leaves the liquidation too close', () => {
    expect(riskRefusals(order, { ...context, liquidationAfter: d('91000') }, limits)).toEqual(['near-liquidation']);
    expect(riskRefusals(order, { ...context, liquidationAfter: d('90000') }, limits)).toEqual([]);
  });

  it('always lets a reduce-only order through, if it really reduces', () => {
    const reduce = limitBuy('0.005', '100000', { side: 'sell', reduceOnly: true });
    const holding = { ...context, mark: null, position: d('0.01'), resultToday: d('-1000'), ordersLastMinute: 99 };
    expect(riskRefusals(reduce, holding, limits)).toEqual([]);
    expect(riskRefusals(reduce, { ...holding, position: d('0.004') }, limits)).toEqual(['not-reducing']);
    expect(riskRefusals(reduce, { ...holding, position: d('-0.01') }, limits)).toEqual(['not-reducing']);
    expect(riskRefusals(reduce, { ...holding, position: d('0') }, limits)).toEqual(['not-reducing']);
  });
});
