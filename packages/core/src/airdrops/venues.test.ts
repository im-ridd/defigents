import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { costPerPoint } from './venues.ts';

describe('costPerPoint', () => {
  it('divides what was spent by the points', () => {
    expect(costPerPoint(decimal('12.5'), decimal('1000'))).toBe('0.0125');
  });

  it('has no cost without points', () => {
    expect(costPerPoint(decimal('12.5'), null)).toBeNull();
    expect(costPerPoint(decimal('12.5'), decimal('0'))).toBeNull();
    expect(costPerPoint(decimal('12.5'), decimal('-3'))).toBeNull();
  });
});
