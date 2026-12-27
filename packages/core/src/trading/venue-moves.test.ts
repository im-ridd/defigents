import { describe, expect, it } from 'vitest';
import { arrivalOf, arrivalsSince, type AwaitedMove, type VenueArrival } from './venue-moves.ts';

const SENT = Date.UTC(2026, 11, 25, 20);
const move = (over: Partial<AwaitedMove> = {}): AwaitedMove => ({
  amount: 25_000_000n,
  sentAt: new Date(SENT),
  claimed: new Set(),
  ...over,
});
const arrival = (key: string, seconds: number, amount: bigint): VenueArrival => ({
  key,
  at: new Date(SENT + seconds * 1000),
  amount,
});

describe('arrivalOf', () => {
  it('finds the whole amount, or what is left after the fee of the venue', () => {
    expect(arrivalOf(move(), [arrival('a', 60, 25_000_000n)])?.key).toBe('a');
    expect(arrivalOf(move(), [arrival('a', 260, 24_000_000n)])?.key).toBe('a');
  });

  it('leaves out other amounts, and what came in before', () => {
    expect(arrivalOf(move(), [arrival('more', 60, 25_000_001n), arrival('less', 60, 22_000_000n)])).toBeUndefined();
    expect(arrivalOf(move({ amount: 1_500_000n }), [arrival('none', 60, 0n)])).toBeUndefined();
    expect(arrivalOf(move(), [arrival('before', -60, 25_000_000n)])).toBeUndefined();
    // A few seconds are only the clocks.
    expect(arrivalOf(move(), [arrival('clocks', -5, 25_000_000n)])?.key).toBe('clocks');
    expect(arrivalsSince(new Date(SENT))).toEqual(new Date(SENT - 10_000));
  });

  it('gives each of two equal moves its own arrival, the earliest first', () => {
    const arrivals = [arrival('second', 90, 25_000_000n), arrival('first', 60, 25_000_000n)];
    expect(arrivalOf(move(), arrivals)?.key).toBe('first');
    expect(arrivalOf(move({ claimed: new Set(['first']) }), arrivals)?.key).toBe('second');
  });
});
