import { describe, expect, it } from 'vitest';
import { amount } from './amount.ts';
import { addDecimals, compareDecimals, roundDecimal, sumDecimals, valueOf } from './decimal-math.ts';
import { decimal } from './decimal.ts';

describe('decimal math', () => {
  it('values a quantity exactly', () => {
    expect(valueOf(amount(1_500_000_000_000_000_000n, 18), decimal('3000.25'))).toBe('4500.375');
    expect(valueOf(amount(1n, 18), decimal('0.000000000001'))).toBe('0.000000000000000000000000000001');
    expect(valueOf(amount(0n, 6), decimal('1'))).toBe('0');
  });

  it('adds values with different scales, including 0.1 + 0.2', () => {
    expect(addDecimals(decimal('0.1'), decimal('0.2'))).toBe('0.3');
    expect(sumDecimals([decimal('10'), decimal('-2.5'), decimal('0.005')])).toBe('7.505');
    expect(sumDecimals([])).toBe('0');
  });

  it('compares values', () => {
    expect(compareDecimals(decimal('1.10'), decimal('1.1'))).toBe(0);
    expect(compareDecimals(decimal('-1'), decimal('0.5'))).toBe(-1);
    expect(compareDecimals(decimal('100'), decimal('99.999'))).toBe(1);
  });

  it('rounds half away from zero', () => {
    expect(roundDecimal(decimal('4500.375'), 2)).toBe('4500.38');
    expect(roundDecimal(decimal('-0.005'), 2)).toBe('-0.01');
    expect(roundDecimal(decimal('0.004'), 2)).toBe('0');
    expect(roundDecimal(decimal('12'), 2)).toBe('12');
  });
});
