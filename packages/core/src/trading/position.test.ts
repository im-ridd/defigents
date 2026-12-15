import { describe, expect, it } from 'vitest';
import {
  applyFill,
  applyFunding,
  entryPrice,
  exposureAt,
  flatPosition,
  positionOf,
  resultAt,
  unrealizedAt,
} from './position.ts';
import { BTC, d, fill } from './trading-fixtures.test-support.ts';

describe('positions from fills', () => {
  it('grows a long at average cost and realizes on the way down', () => {
    const position = positionOf(BTC, [
      fill('buy', '1', '100', '0.05'),
      fill('buy', '1', '110', '0.05'),
      fill('sell', '0.5', '120', '0.03'),
    ]);
    expect(position).toMatchObject({ size: '1.5', cost: '157.5', realized: '7.5', fees: '0.13' });
    expect(entryPrice(position, 2)).toBe('105');
    expect(unrealizedAt(position, d('100'))).toBe('-7.5');
    expect(resultAt(position, d('100'))).toBe('-0.13');
  });

  it('realizes a short when bought back lower', () => {
    const position = positionOf(BTC, [fill('sell', '2', '100'), fill('buy', '1', '90')]);
    expect(position).toMatchObject({ size: '-1', cost: '100', realized: '10' });
    expect(unrealizedAt(position, d('80'))).toBe('20');
    expect(exposureAt(position, d('80'))).toBe('80');
  });

  it('flips through zero: the rest opens the other way at the fill price', () => {
    const position = positionOf(BTC, [fill('buy', '1', '100'), fill('sell', '3', '110')]);
    expect(position).toMatchObject({ size: '-2', cost: '220', realized: '10' });
    expect(entryPrice(position, 2)).toBe('110');
  });

  it('keeps every cent when a cost does not divide: realized plus what is still open adds up', () => {
    // 302 over 3 coins: each third is 100.666…, rounded; the last close takes what is left.
    let position = positionOf(BTC, [fill('buy', '1', '100'), fill('buy', '2', '101')]);
    position = applyFill(position, fill('sell', '1', '100'));
    expect(position.realized).toBe('-0.666666666666666666');
    position = applyFill(position, fill('sell', '1', '100'));
    expect(position.size).toBe('1');
    position = applyFill(position, fill('sell', '1', '100'));
    expect(position).toMatchObject({ size: '0', cost: '0', realized: '-2' });
    expect(entryPrice(position, 2)).toBeUndefined();
    expect(unrealizedAt(position, d('1'))).toBe('0');
  });

  it('adds funding to the result, received or paid', () => {
    const position = applyFunding(applyFunding(flatPosition(BTC), d('1.25')), d('-0.5'));
    expect(position.funding).toBe('0.75');
    expect(resultAt(position, d('1'))).toBe('0.75');
  });

  it('reads the fills in time order, whatever order they come in', () => {
    const buy = fill('buy', '1', '100');
    const sell = fill('sell', '1', '120');
    expect(positionOf(BTC, [sell, buy])).toEqual(positionOf(BTC, [buy, sell]));
  });
});
