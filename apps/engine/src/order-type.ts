import { decimal, type OrderType } from '@defigents/core';
import { z } from 'zod';

/**
 * An order's type as `trade_orders.order_type` holds it: `core`'s `OrderType` in JSON, exact
 * decimals as strings. Read back strictly: a row that does not match is not sent anywhere.
 */

const price = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .transform((text) => decimal(text));

export const orderTypeSchema: z.ZodType<OrderType> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('limit'), price, timeInForce: z.enum(['gtc', 'ioc', 'post-only']) }),
  z.strictObject({ kind: z.literal('market'), worstPrice: price }),
  z.strictObject({
    kind: z.literal('trigger'),
    trigger: z.enum(['take-profit', 'stop']),
    triggerPrice: price,
    worstPrice: price,
  }),
  z.strictObject({
    kind: z.literal('trailing'),
    distanceBps: z.number().int().min(1).max(5000),
    activationPrice: price.nullable(),
  }),
  z.strictObject({
    kind: z.literal('twap'),
    minutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60),
  }),
]);
