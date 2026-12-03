import { compareDecimals, type DecimalString } from '@defigents/core';

/** Prices of one bucket (-1 = before the range: only its close counts). */
export interface BucketPrices {
  readonly bucket: number;
  readonly open: DecimalString;
  readonly high: DecimalString;
  readonly low: DecimalString;
  readonly close: DecimalString;
}

export interface Candle {
  readonly bucket: number;
  readonly open: DecimalString;
  readonly high: DecimalString;
  readonly low: DecimalString;
  readonly close: DecimalString;
}

const max = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) >= 0 ? a : b);
const min = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) <= 0 ? a : b);

/**
 * Candles of a price chart (coin page): each opens at the previous close, so they join, and its
 * high and low include that open. A bucket without prices repeats the last close (a flat candle);
 * buckets before the first price are left out. Pure: no I/O.
 */
export function toCandles(buckets: number, rows: readonly BucketPrices[]): Candle[] {
  const byBucket = new Map(rows.map((r) => [r.bucket, r]));
  let last = byBucket.get(-1)?.close;
  const candles: Candle[] = [];
  for (let bucket = 0; bucket < buckets; bucket++) {
    const row = byBucket.get(bucket);
    if (row) {
      const open = last ?? row.open;
      candles.push({ bucket, open, high: max(row.high, open), low: min(row.low, open), close: row.close });
      last = row.close;
    } else if (last !== undefined) {
      candles.push({ bucket, open: last, high: last, low: last, close: last });
    }
  }
  return candles;
}

/**
 * Candles of the providers where there are (ADR 0021), our own price readings before the first of
 * them (a provider that answered only the last weeks) or instead of them (an asset not charted
 * yet). Rows are per bucket start; null is the last one before the chart's window.
 */
export function withReadings<R extends { readonly bucketStart: Date | null }>(
  candles: readonly R[],
  readings: readonly R[],
): R[] {
  const starts = candles.flatMap((r) => (r.bucketStart === null ? [] : [r.bucketStart.getTime()]));
  if (starts.length === 0) return [...readings];
  const first = Math.min(...starts);
  const carried = candles.some((r) => r.bucketStart === null);
  const before = readings.filter((r) => (r.bucketStart === null ? !carried : r.bucketStart.getTime() < first));
  return [...before, ...candles];
}
