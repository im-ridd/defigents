import type { Bar } from '@defigents/strategies';
import { z } from 'zod';
import { aggregate, MINUTE, TIMEFRAMES, TIMEFRAME_NAMES, type Timeframe } from './bars.ts';
import type { MomentRule } from './deck.ts';
import { InvalidDeckError } from './errors.ts';

/** The candles of a question, all it needs: nothing else of that coin is kept. */
export interface QuestionBars {
  /** Up to the start of the question, for every length; the last one may still be forming. */
  readonly past: Readonly<Record<Timeframe, readonly Bar[]>>;
  /** The five minute candles from the start on. */
  readonly future: readonly Bar[];
}

/** One question, with its secrets: only the server sees it like this. */
export interface DeckQuestion {
  readonly number: number;
  readonly coin: string;
  /** When it starts, in milliseconds. */
  readonly at: number;
  readonly rule: MomentRule['kind'];
  /** Fraction paid on each side by a market order. */
  readonly marketCost: number;
  readonly bars: QuestionBars;
}

/** The candles kept for each length: 400 on the chart, and the 250 before them that a 200 candle average needs. */
export const SHOWN = 400;
export const WARM_UP = 250;

/** Minutes from the start of the question, open, high, low, close, volume. */
const row = z.tuple([
  z.number().int(),
  z.number().positive(),
  z.number().positive(),
  z.number().positive(),
  z.number().positive(),
  z.number().nonnegative(),
]);
const rows = z.array(row).min(1);
const packedBarsSchema = z.strictObject({
  past: z.strictObject({ '5m': rows, '15m': rows, '1h': rows, '4h': rows, '1d': rows }),
  future: rows,
});
type PackedBars = z.infer<typeof packedBarsSchema>;

/** `base` are five minute candles, from long before `at` to the end of the question. */
export function packBars(base: readonly Bar[], at: number): PackedBars {
  const pack = (x: Bar): z.infer<typeof row> => [
    (x.time - at) / MINUTE,
    x.open,
    x.high,
    x.low,
    x.close,
    // The volume is only drawn: five figures are more than a chart shows.
    Number(x.volume.toPrecision(5)),
  ];
  const before = base.filter((x) => x.time < at);
  const past = Object.fromEntries(
    TIMEFRAME_NAMES.map((name) => [
      name,
      aggregate(before, name)
        .slice(-(SHOWN + WARM_UP))
        .map(pack),
    ]),
  );
  return parsePacked({ past, future: base.filter((x) => x.time >= at).map(pack) });
}

/** Reads back what `packBars` wrote. */
export function parseBars(value: unknown, at: number): QuestionBars {
  const { past, future } = parsePacked(value);
  const unpack = ([minutes, open, high, low, close, volume]: z.infer<typeof row>): Bar => ({
    time: at + minutes * MINUTE,
    open,
    high,
    low,
    close,
    volume,
  });
  return {
    past: {
      '5m': past['5m'].map(unpack),
      '15m': past['15m'].map(unpack),
      '1h': past['1h'].map(unpack),
      '4h': past['4h'].map(unpack),
      '1d': past['1d'].map(unpack),
    },
    future: future.map(unpack),
  };
}

function parsePacked(value: unknown): PackedBars {
  const parsed = packedBarsSchema.safeParse(value);
  if (!parsed.success) throw new InvalidDeckError('The candles of a question are missing or damaged');
  return parsed.data;
}

/** The candles of one length known at an instant, the last still forming; `keep` counts from the newest. */
export function barsUntil({ past, future }: QuestionBars, until: number, timeframe: Timeframe, keep: number): Bar[] {
  const later = future.filter((x) => x.time < until);
  // Only as many old candles as needed: the newer ones may take their place.
  const old = past[timeframe].slice(-keep);
  return aggregate([...old, ...later], timeframe).slice(-keep);
}

/** How many more candles of a length fit in some time. */
export function barsIn(duration: number, timeframe: Timeframe): number {
  return Math.ceil(Math.max(duration, 0) / TIMEFRAMES[timeframe]);
}
