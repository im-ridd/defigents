import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, exactAmount } from './activity-service.ts';

describe('activity cursor', () => {
  it('round-trips the position of the last row', () => {
    const position = { ts: new Date('2026-03-01T10:00:00.123Z'), hash: '0xabc' };
    expect(decodeCursor(encodeCursor(position))).toEqual(position);
  });

  it('ignores cursors that are not ours', () => {
    expect(decodeCursor(undefined)).toBeUndefined();
    expect(decodeCursor('not-a-cursor')).toBeUndefined();
  });
});

describe('exactAmount', () => {
  it('keeps the sign and every digit; unknown decimals give no amount', () => {
    expect(exactAmount('-1500000', 6)).toBe('-1.5');
    expect(exactAmount('123456789012345678901234567890', 18)).toBe('123456789012.34567890123456789');
    expect(exactAmount('5', null)).toBeNull();
  });
});
