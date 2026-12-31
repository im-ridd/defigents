import {
  compareDecimals,
  decimal,
  decimalFromNumber,
  divideDecimals,
  type DecimalString,
  type MarketMetric,
  type MarketMetricKind,
  type PerpMinute,
  type PerpTape,
} from '@defigents/core';
import { ProviderError, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

/** The coins whose crowd is read on Binance and Bybit: the largest, where the derivatives are. */
export const MARKET_MAJORS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'] as const;

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/;

/** A decimal sent as text ("0.6612"). */
export const DecimalText = z
  .string()
  .regex(DECIMAL_TEXT)
  .transform((text) => decimal(text));

/** A decimal sent as a JSON number, kept as the exact text of that number. */
export const DecimalNumber = z
  .number()
  .refine((n) => Number.isFinite(n))
  .transform((n) => decimalFromNumber(n));

/** Epoch milliseconds, as a number or as text. */
export const EpochMs = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/).transform(Number)]);

/** Reads one JSON answer and checks its shape: a different shape is the provider's fault. */
export async function readJson<T>(http: HttpClient, url: string, schema: z.ZodType<T>, what: string): Promise<T> {
  const parsed = schema.safeParse(await http.json({ url }));
  if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', `invalid ${what}`);
  return parsed.data;
}

/** Reads a heavy source no more often than every `everyMs`: in between it gives nothing. */
export class Cadence {
  readonly #clock: Clock;
  readonly #everyMs: number;
  #readAt: number | undefined;

  constructor(clock: Clock, everyMs: number) {
    this.#clock = clock;
    this.#everyMs = everyMs;
  }

  /** The figures `read` gives, or none before its time; a failed reading is tried again at the next call. */
  async run(read: () => Promise<readonly MarketMetric[]>): Promise<readonly MarketMetric[]> {
    const now = this.#clock.now();
    if (this.#readAt !== undefined && now - this.#readAt < this.#everyMs) return [];
    const figures = await read();
    this.#readAt = now;
    return figures;
  }
}

/** A figure measured at `atMs`. */
export function figure(
  venue: string,
  metric: MarketMetricKind,
  subject: string,
  value: DecimalString,
  atMs: number,
): MarketMetric {
  return { venue, metric, subject, value, at: new Date(atMs) };
}

export const MINUTE_MS = 60_000;

/** The minutes of a venue's one-minute candles that had trades, within the ones asked for. */
export function tapeOf(
  candles: readonly (PerpMinute & { readonly volume: DecimalString })[],
  from: number,
  minutes: number,
): PerpTape {
  const kept = candles
    .filter((c) => c.start >= from && c.start < from + minutes * MINUTE_MS && Number(c.volume) > 0)
    .sort((a, b) => a.start - b.start)
    .map(({ start, low, high, close }) => ({ start, low, high, close }));
  return { from, minutes: kept };
}

const lower = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) <= 0 ? a : b);
const higher = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) >= 0 ? a : b);

export interface TapeTrade {
  /** Epoch milliseconds. */
  readonly at: number;
  readonly price: DecimalString;
}

/**
 * The minutes of a venue's last trades, in any order: for the venues whose candles move without any.
 * `most` is as many as the venue gives, so a full answer may hide older ones of its first minute.
 */
export function tapeOfTrades(last: readonly TapeTrade[], most: number, from: number, minutes: number): PerpTape {
  const trades = [...last].sort((a, b) => a.at - b.at);
  const oldest = trades[0]?.at ?? from;
  const since = trades.length < most ? from : (Math.floor(oldest / MINUTE_MS) + 1) * MINUTE_MS;
  const start = Math.max(from, since);
  const kept = new Map<number, PerpMinute>();
  for (const { at, price } of trades) {
    const minute = Math.floor(at / MINUTE_MS) * MINUTE_MS;
    if (minute < start || minute >= from + minutes * MINUTE_MS) continue;
    const { low, high } = kept.get(minute) ?? { low: price, high: price };
    kept.set(minute, { start: minute, low: lower(low, price), high: higher(high, price), close: price });
  }
  return { from: start, minutes: [...kept.values()] };
}

const RATE_PLACES = 12;
const HOUR_MS = 3_600_000;

/** A funding rate paid every `hours` hours, per hour (the unit of the `funding` metric). */
export function perHour(rate: DecimalString, hours: number): DecimalString | undefined {
  if (!Number.isFinite(hours) || hours <= 0) return undefined;
  return divideDecimals(rate, decimalFromNumber(hours), RATE_PLACES);
}

/** Whole hours between two moments in milliseconds; undefined when not a positive whole number. */
export function hoursBetween(fromMs: number, toMs: number): number | undefined {
  const hours = (toMs - fromMs) / HOUR_MS;
  return Number.isInteger(hours) && hours > 0 ? hours : undefined;
}

/**
 * The rows of a venue-wide list that have the shape read: one of another shape (a kind of market
 * not read) is left out; a list without any is the provider's fault.
 */
export function rowsOf<T>(rows: readonly unknown[], schema: z.ZodType<T>, service: string, what: string): T[] {
  const kept = rows.flatMap((row) => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  if (kept.length === 0) throw new ProviderError(service, 'invalid-response', `no ${what}`);
  return kept;
}
