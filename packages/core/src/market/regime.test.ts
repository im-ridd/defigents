import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { marketRegime, regimeValue } from './regime.ts';

/** `days` closes going from `from` to `to` in a straight line. */
function line(from: number, to: number, days: number): string[] {
  return Array.from({ length: days }, (_, i) => String(from + ((to - from) * i) / (days - 1)));
}

describe('market regime', () => {
  it('calls a steady rise bull, a steady fall bear', () => {
    const up = marketRegime(line(100, 299, 200).map((c) => decimal(c)));
    expect(up).toMatchObject({ regime: 'bull', close: '299', sma200: '199.5', sma50: '274.5' });
    // 30 days before the last close: 269 → 299 / 269 − 1.
    expect(up?.return30d).toBe('0.11152416');
    expect(marketRegime(line(299, 100, 200).map((c) => decimal(c)))?.regime).toBe('bear');
  });

  it('calls range a fall that is still above the long average', () => {
    const closes = [...line(100, 300, 150), ...line(300, 210, 50)].map((c) => decimal(c));
    expect(marketRegime(closes)?.regime).toBe('range');
  });

  it('needs 200 days, and stores the regime as a number', () => {
    expect(marketRegime(line(1, 2, 199).map((c) => decimal(c)))).toBeUndefined();
    expect([regimeValue('bull'), regimeValue('range'), regimeValue('bear')]).toEqual(['1', '0', '-1']);
  });
});
