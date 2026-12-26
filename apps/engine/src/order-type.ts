import { decimal, type ManagedState, type OrderType } from '@defigents/core';
import { z } from 'zod';

/**
 * An order's type as `trade_orders.order_type` holds it: `core`'s `OrderType` in JSON, exact
 * decimals as strings. Read back strictly: a row that does not match is not sent anywhere.
 */

const price = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .transform((text) => decimal(text));

const trailDistanceSchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('bps'), value: z.number().int().min(1).max(5000) }),
  z.strictObject({ unit: z.literal('price'), value: price }),
]);

export const orderTypeSchema: z.ZodType<OrderType> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('limit'), price, timeInForce: z.enum(['gtc', 'ioc', 'post-only']) }),
  z.strictObject({ kind: z.literal('market'), worstPrice: price }),
  z.strictObject({
    kind: z.literal('trigger'),
    trigger: z.enum(['take-profit', 'stop']),
    triggerPrice: price,
    worstPrice: price,
  }),
  z.strictObject({ kind: z.literal('trailing'), distance: trailDistanceSchema, activationPrice: price.nullable() }),
  z.strictObject({
    kind: z.literal('breakeven'),
    afterGainBps: z.number().int().min(1).max(5000),
    offsetBps: z.number().int().min(0).max(1000),
  }),
  z.strictObject({ kind: z.literal('time-exit'), at: z.iso.datetime().transform((text) => new Date(text)) }),
  z.strictObject({
    kind: z.literal('twap'),
    minutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60),
  }),
]);

/** A managed exit's memory as `trade_orders.engine_state` holds it; a row that does not match starts afresh. */
const managedStateSchema = z.strictObject({
  best: price.nullable(),
  stop: price.nullable(),
  placedAt: z.iso
    .datetime()
    .transform((text) => new Date(text))
    .nullable(),
  retries: z.number().int().min(0),
  /** A bot's trailing distance, set at each candle (Agents 4-7). */
  distance: trailDistanceSchema.optional(),
  /** Who moves the trailing stop, where the venue may (ADR 0058). */
  keeper: z.enum(['venue', 'engine']).optional(),
});

export function managedStateOf(value: unknown): ManagedState | null {
  if (value === null || value === undefined) return null;
  const parsed = managedStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
