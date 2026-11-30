import { describe, expect, it } from 'vitest';
import { decimal, decimalFromNumber } from './decimal.ts';
import { InvalidAmountError } from './errors.ts';

describe('decimal', () => {
  it.each([
    ['012.3400', '12.34'],
    ['0.000', '0'],
    ['-0.0', '0'],
    ['-1.50', '-1.5'],
    [' 42 ', '42'],
  ])('normalises "%s" to "%s"', (input, expected) => {
    expect(decimal(input)).toBe(expected);
  });

  it.each(['', '1e5', '1.', '.5', 'abc', '1,5'])('rejects "%s"', (input) => {
    expect(() => decimal(input)).toThrow(InvalidAmountError);
  });
});

describe('decimalFromNumber', () => {
  it.each([
    [0.1, '0.1'],
    [3456.78, '3456.78'],
    [1.5e-7, '0.00000015'],
    [2e-10, '0.0000000002'],
    [1e21, '1000000000000000000000'],
    [-1.25e-3, '-0.00125'],
    [0, '0'],
  ])('converts %d to "%s"', (input, expected) => {
    expect(decimalFromNumber(input)).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('rejects %d', (input) => {
    expect(() => decimalFromNumber(input)).toThrow(InvalidAmountError);
  });
});
