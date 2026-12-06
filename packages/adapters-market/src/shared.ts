import {
  decimal,
  decimalFromNumber,
  type DecimalString,
  type MarketMetric,
  type MarketMetricKind,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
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
