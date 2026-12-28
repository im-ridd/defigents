import type { Candle } from './candles.ts';

/** A value per candle; null until there is enough history. */
export type Line = (number | null)[];

export function average(values: readonly number[], length: number): Line {
  let sum = 0;
  return values.map((value, i) => {
    sum += value - (values[i - length] ?? 0);
    return i >= length - 1 ? sum / length : null;
  });
}

/** Wilder's smoothing: the first value is a plain average, then each new one weighs 1/length. */
function wilder(values: readonly number[], length: number): Line {
  let last = 0;
  return values.map((value, i) => {
    if (i < length) {
      last += value / length;
      return i === length - 1 ? last : null;
    }
    last += (value - last) / length;
    return last;
  });
}

export function rsi(closes: readonly number[], length = 14): Line {
  const moves = closes.slice(1).map((close, i) => close - (closes[i] ?? close));
  const ups = wilder(
    moves.map((x) => Math.max(x, 0)),
    length,
  );
  const downs = wilder(
    moves.map((x) => Math.max(-x, 0)),
    length,
  );
  const line = ups.map((up, i) => {
    const down = downs[i] ?? null;
    if (up === null || down === null) return null;
    return up + down === 0 ? 50 : (100 * up) / (up + down);
  });
  return closes.length === 0 ? [] : [null, ...line];
}

/** Average true range, in price. */
export function atr(candles: readonly Candle[], length = 14): Line {
  const ranges = candles.map((x, i) => {
    const before = candles[i - 1]?.c ?? x.o;
    return Math.max(x.h, before) - Math.min(x.l, before);
  });
  return wilder(ranges, length);
}
