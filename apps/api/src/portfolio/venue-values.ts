import { decimal, roundDecimal, sumDecimals, type DecimalString } from '@defigents/core';

/** One reading of a managed wallet's account on a venue (Agents 3-10f). */
export interface VenueValueRow {
  readonly managedWalletId: string;
  readonly venue: string;
  readonly at: Date;
  readonly value: DecimalString;
}

/** A point of a chart: the bucket's index and its value. */
export interface ValuePoint {
  readonly index: number;
  readonly totalUsd: DecimalString;
}

const ZERO = decimal('0');
const CENTS = 2;

/**
 * A chart with the venue accounts added: at the end of each bucket every account counts with its
 * latest reading, and not at all before its first one. A bucket with neither holdings nor a reading
 * is left out, as before the first holdings. `ends` (one per bucket) and `rows` oldest first.
 */
export function addVenueValues(
  points: readonly ValuePoint[],
  ends: readonly number[],
  rows: readonly VenueValueRow[],
): ValuePoint[] {
  if (rows.length === 0) return [...points];
  const held = new Map(points.map((p) => [p.index, p.totalUsd]));
  const latest = new Map<string, DecimalString>();
  let next = 0;
  const merged: ValuePoint[] = [];
  ends.forEach((end, index) => {
    for (let row = rows[next]; row !== undefined && row.at.getTime() <= end; row = rows[next]) {
      latest.set(`${row.managedWalletId} ${row.venue}`, row.value);
      next += 1;
    }
    const onChain = held.get(index);
    if (onChain === undefined && latest.size === 0) return;
    merged.push({ index, totalUsd: roundDecimal(sumDecimals([onChain ?? ZERO, ...latest.values()]), CENTS) });
  });
  return merged;
}
