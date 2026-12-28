/** Candles in time order. Times are the opening instants, in milliseconds. */
export interface Candle {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const TIMEFRAMES = { '5m': 5 * MINUTE, '15m': 15 * MINUTE, '1h': HOUR, '4h': 4 * HOUR, '1d': DAY } as const;
export type Timeframe = keyof typeof TIMEFRAMES;
export const TIMEFRAME_NAMES = Object.keys(TIMEFRAMES) as Timeframe[];

/** The length of the candles on disk: everything longer is built from them. */
export const BASE = TIMEFRAMES['5m'];

/** The candles of every length built from the same ones, each built once. */
export function allTimeframes(base: readonly Candle[]): (timeframe: Timeframe) => readonly Candle[] {
  const built = new Map<Timeframe, readonly Candle[]>([['5m', base]]);
  return (timeframe) => {
    const candles = built.get(timeframe) ?? aggregate(base, timeframe);
    built.set(timeframe, candles);
    return candles;
  };
}

/** Longer candles from shorter ones. The last may still be forming: it holds only what the input holds. */
export function aggregate(candles: readonly Candle[], timeframe: Timeframe): Candle[] {
  const size = TIMEFRAMES[timeframe];
  const out: Candle[] = [];
  let open: { t: number; o: number; h: number; l: number; c: number; v: number } | undefined;
  for (const x of candles) {
    const t = Math.floor(x.t / size) * size;
    if (open?.t === t) {
      open.h = Math.max(open.h, x.h);
      open.l = Math.min(open.l, x.l);
      open.c = x.c;
      open.v += x.v;
    } else {
      open = { t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v };
      out.push(open);
    }
  }
  return out;
}
