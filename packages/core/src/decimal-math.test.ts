import { describe, expect, it } from 'vitest';
import { amount } from './amount.ts';
import {
  addDecimals,
  compareDecimals,
  decimalPlaces,
  divideDecimals,
  ExactSum,
  isMultipleOf,
  multiplyDecimals,
  negateDecimal,
  parseDecimal,
  roundDecimal,
  roundToSignificant,
  roundToStep,
  significantDigits,
  subtractDecimals,
  sumDecimals,
  valueOf,
} from './decimal-math.ts';
import { decimal } from './decimal.ts';

describe('decimal math', () => {
  it('values a quantity exactly', () => {
    expect(valueOf(amount(1_500_000_000_000_000_000n, 18), decimal('3000.25'))).toBe('4500.375');
    expect(valueOf(amount(1n, 18), decimal('0.000000000001'))).toBe('0.000000000000000000000000000001');
    expect(valueOf(amount(0n, 6), decimal('1'))).toBe('0');
  });

  it('adds values with different scales, including 0.1 + 0.2', () => {
    expect(addDecimals(decimal('0.1'), decimal('0.2'))).toBe('0.3');
    expect(multiplyDecimals(decimal('1.5'), decimal('-0.02'))).toBe('-0.03');
    expect(sumDecimals([decimal('10'), decimal('-2.5'), decimal('0.005')])).toBe('7.505');
    expect(sumDecimals([])).toBe('0');
    // Products added exactly, whatever their scales: 1.5 ETH × 3000.25 + 0.000001 × 0.5 + 2.
    const sum = new ExactSum();
    sum.addValue(amount(1_500_000_000_000_000_000n, 18), parseDecimal(decimal('3000.25')));
    sum.addValue(amount(1n, 6), parseDecimal(decimal('0.5')));
    sum.add(parseDecimal(decimal('2')));
    expect(sum.total()).toBe(addDecimals(decimal('4502.375'), decimal('0.0000005')));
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

describe('divideDecimals', () => {
  it('divides exactly to the decimals asked, rounding down', () => {
    expect(divideDecimals(decimal('0.0000274547'), decimal('0.05'), 6)).toBe('0.000549');
    expect(divideDecimals(decimal('1'), decimal('3'), 4)).toBe('0.3333');
    expect(divideDecimals(decimal('10'), decimal('0'), 2)).toBeUndefined();
  });
});

describe('step rounding', () => {
  const d = decimal;

  it('subtracts and negates exactly', () => {
    expect(subtractDecimals(d('1.5'), d('0.25'))).toBe('1.25');
    expect(subtractDecimals(d('0.1'), d('0.3'))).toBe('-0.2');
    expect(negateDecimal(d('-2.5'))).toBe('2.5');
    expect(negateDecimal(d('0'))).toBe('0');
  });

  it('rounds to a step on the side asked, negatives included', () => {
    expect(roundToStep(d('1.23456'), d('0.001'), 'down')).toBe('1.234');
    expect(roundToStep(d('1.23456'), d('0.001'), 'up')).toBe('1.235');
    expect(roundToStep(d('1.234'), d('0.001'), 'up')).toBe('1.234');
    expect(roundToStep(d('-1.2345'), d('0.01'), 'down')).toBe('-1.24');
    expect(roundToStep(d('-1.2345'), d('0.01'), 'up')).toBe('-1.23');
    expect(roundToStep(d('17'), d('5'), 'down')).toBe('15');
    expect(() => roundToStep(d('1'), d('0'), 'down')).toThrow();
  });

  it('tells multiples of a step', () => {
    expect(isMultipleOf(d('0.03'), d('0.01'))).toBe(true);
    expect(isMultipleOf(d('0.035'), d('0.01'))).toBe(false);
    expect(isMultipleOf(d('1'), d('0'))).toBe(false);
  });

  it('rounds to significant figures with a cap on decimals, never cutting whole numbers', () => {
    expect(roundToSignificant(d('3456.789'), 5, 6, 'down')).toBe('3456.7');
    expect(roundToSignificant(d('3456.789'), 5, 6, 'up')).toBe('3456.8');
    expect(roundToSignificant(d('123456.7'), 5, 6, 'down')).toBe('123456');
    expect(roundToSignificant(d('0.000123456'), 5, 6, 'down')).toBe('0.000123');
    expect(roundToSignificant(d('0.000123456'), 5, 8, 'up')).toBe('0.00012346');
    expect(roundToSignificant(d('9.99995'), 5, 6, 'up')).toBe('10');
    expect(roundToSignificant(d('0'), 5, 6, 'up')).toBe('0');
  });

  it('counts decimal places and significant digits', () => {
    expect(decimalPlaces(d('0.001'))).toBe(3);
    expect(decimalPlaces(d('12'))).toBe(0);
    expect(significantDigits(d('0.0012'))).toBe(2);
    expect(significantDigits(d('1200'))).toBe(4);
    expect(significantDigits(d('-12.5'))).toBe(3);
  });
});
