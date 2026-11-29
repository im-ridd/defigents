import { describe, expect, it } from 'vitest';
import { addAmounts, amount, formatUnits, isZero, parseUnits, subtractAmounts } from './amount.ts';
import { InvalidAmountError } from './errors.ts';

describe('parseUnits / formatUnits', () => {
  it.each([
    ['100.000072', 6, 100_000_072n],
    ['0.006132339170145383', 18, 6_132_339_170_145_383n],
    ['5', 6, 5_000_000n],
    ['-2.5', 8, -250_000_000n],
    ['0', 0, 0n],
  ])('"%s" with %i decimals is %s base units and back', (text, decimals, raw) => {
    const parsed = parseUnits(text, decimals);
    expect(parsed.raw).toBe(raw);
    expect(formatUnits(parsed)).toBe(text);
  });

  it('keeps precision beyond Number.MAX_SAFE_INTEGER', () => {
    const big = parseUnits('13766.000000000000000001', 18);
    expect(big.raw).toBe(13_766_000_000_000_000_000_001n);
    expect(formatUnits(big)).toBe('13766.000000000000000001');
  });

  it('drops trailing zeros when formatting', () => {
    expect(formatUnits(amount(4_800_000n, 6))).toBe('4.8');
    expect(formatUnits(amount(-0n, 6))).toBe('0');
  });

  it('rejects more fractional digits than the asset supports', () => {
    expect(() => parseUnits('1.1234567', 6)).toThrow(InvalidAmountError);
  });

  it.each(['', 'abc', '1,5', '1.', '.5', '1e18', '--1'])('rejects "%s"', (text) => {
    expect(() => parseUnits(text, 18)).toThrow(InvalidAmountError);
  });

  it('rejects invalid decimals', () => {
    expect(() => amount(1n, -1)).toThrow(InvalidAmountError);
    expect(() => amount(1n, 1.5)).toThrow(InvalidAmountError);
    expect(() => amount(1n, 256)).toThrow(InvalidAmountError);
  });
});

describe('arithmetic', () => {
  it('adds and subtracts amounts of the same asset exactly', () => {
    const supplied = parseUnits('100', 6);
    const withdrawn = parseUnits('10', 6);
    expect(formatUnits(subtractAmounts(supplied, withdrawn))).toBe('90');
    expect(formatUnits(addAmounts(supplied, withdrawn))).toBe('110');
    expect(isZero(subtractAmounts(supplied, supplied))).toBe(true);
  });

  it('refuses to mix assets with different decimals', () => {
    expect(() => addAmounts(parseUnits('1', 6), parseUnits('1', 18))).toThrow(InvalidAmountError);
  });
});
