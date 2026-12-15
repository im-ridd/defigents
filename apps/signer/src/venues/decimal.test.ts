import { describe, expect, it } from 'vitest';
import { formatUnits, notionalUnits, parseUnits, wireDecimal } from './decimal.ts';

describe('venue decimals', () => {
  it('reads plain decimals exactly and refuses anything else', () => {
    expect(parseUnits('1.5')).toBe(1_500_000_000_000_000_000n);
    expect(parseUnits('0.000000000000000001')).toBe(1n);
    for (const text of ['', '1.', '.5', '-1', '1e3', '0x10', '1.0000000000000000001', ' 1']) {
      expect(parseUnits(text), text).toBeUndefined();
    }
  });

  it('writes decimals as the venue signs them', () => {
    expect(wireDecimal('0100.500')).toBe('100.5');
    expect(wireDecimal('7.000')).toBe('7');
    expect(wireDecimal('0.0')).toBe('0');
    expect(formatUnits(-1_500_000_000_000_000_000n)).toBe('-1.5');
  });

  it('never counts less than an order is worth', () => {
    expect(notionalUnits(parseUnits('100000') ?? 0n, parseUnits('0.002') ?? 0n)).toBe(parseUnits('200'));
    expect(notionalUnits(1n, 1n)).toBe(1n);
  });
});
