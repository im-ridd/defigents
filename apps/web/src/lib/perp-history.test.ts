import { describe, expect, it } from 'vitest';
import { closedRoe, heldFor } from './perp-history.ts';

describe('perp history', () => {
  it('measures the result on the margin used, like a ROE', () => {
    const short = { net: '0.330959', size: '0.00226', entryPrice: '44047', leverage: 10 };
    expect(closedRoe(short)?.toFixed(2)).toBe('3.32');
    expect(closedRoe({ ...short, leverage: null })).toBeNull();
  });

  it('says how long a position was held', () => {
    const at = (ms: number): string => new Date(Date.UTC(2026, 11, 16) + ms).toISOString();
    expect(heldFor(at(0), at(45_000))).toBe('45s');
    expect(heldFor(at(0), at(3 * 60_000 + 29_000))).toBe('3m');
    expect(heldFor(at(0), at(3 * 3_600_000 + 5 * 60_000))).toBe('3h 5m');
    expect(heldFor(at(0), at(2 * 3_600_000))).toBe('2h');
    expect(heldFor(at(0), at(2 * 86_400_000 + 4 * 3_600_000))).toBe('2d 4h');
  });
});
