import { z } from 'zod';
import { ActionRefusedError } from '../../errors.ts';
import { parseUnits, wireDecimal } from '../decimal.ts';
import type { OrderLine } from '../policy.ts';
import type { Packable } from './msgpack.ts';

/**
 * Hyperliquid's actions as callers send them (the venue's own wire format), and as the signer writes
 * them again before signing: the field order is the SDK's, decimals have no stray zeros, and nothing
 * the signer did not check can slip into the bytes it signs. Only what Agents uses today: orders with
 * a client id, trailing stops that close (ADR 0058; the venue took this shape on 2026-12-16),
 * cancels, the scheduled cancel and leverage.
 */

const decimalText = z
  .string()
  .max(40)
  .refine((text) => (parseUnits(text) ?? 0n) > 0n, 'a positive decimal');
const asset = z.number().int().min(0).max(1_000_000);
const cloid = z.string().regex(/^0x[0-9a-f]{32}$/u);

const orderType = z.union([
  z.strictObject({ limit: z.strictObject({ tif: z.enum(['Gtc', 'Ioc', 'Alo']) }) }),
  z.strictObject({
    trigger: z.strictObject({ isMarket: z.boolean(), triggerPx: decimalText, tpsl: z.enum(['tp', 'sl']) }),
  }),
]);

const orderWire = z.strictObject({
  a: asset,
  b: z.boolean(),
  p: decimalText,
  s: decimalText,
  r: z.boolean(),
  t: orderType,
  /** Required: an order without our client id could not be told from someone else's. */
  c: cloid,
});

/** From 0.01% to 99.99%. */
const percent = z
  .string()
  .regex(/^\d{1,2}(?:\.\d{1,2})?%$/u)
  .refine((text) => (parseUnits(text.slice(0, -1)) ?? 0n) > 0n, 'a percentage above zero');

const trailingStop = z.strictObject({
  type: z.literal('trailingStop'),
  asset,
  isBuy: z.boolean(),
  sz: decimalText,
  /** It never opens a position: it has no price a mandate could be checked against. */
  reduceOnly: z.literal(true),
  retracement: z.union([z.strictObject({ pct: percent }), z.strictObject({ px: decimalText })]),
  activationPx: decimalText.nullable(),
});

export const orderActionSchema = z.discriminatedUnion('type', [
  trailingStop,
  z.strictObject({
    type: z.literal('order'),
    orders: z.array(orderWire).min(1).max(20),
    grouping: z.enum(['na', 'normalTpsl', 'positionTpsl']),
  }),
  z.strictObject({
    type: z.literal('updateLeverage'),
    asset,
    isCross: z.boolean(),
    leverage: z.number().int().min(1).max(100),
  }),
]);

export const cancelActionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('cancel'),
    cancels: z
      .array(z.strictObject({ a: asset, o: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }))
      .min(1)
      .max(50),
  }),
  z.strictObject({
    type: z.literal('cancelByCloid'),
    cancels: z.array(z.strictObject({ asset, cloid })).min(1).max(50),
  }),
  z.strictObject({ type: z.literal('scheduleCancel'), time: z.number().int().positive().optional() }),
]);

export type OrderAction = z.infer<typeof orderActionSchema>;
export type CancelAction = z.infer<typeof cancelActionSchema>;
type OrderWire = z.infer<typeof orderWire>;

const wire = (text: string): string => wireDecimal(text) ?? '0';
const units = (text: string): bigint => parseUnits(text) ?? 0n;

function orderTypeWire(t: OrderWire['t']): Packable {
  if ('limit' in t) return { limit: { tif: t.limit.tif } };
  return { trigger: { isMarket: t.trigger.isMarket, triggerPx: wire(t.trigger.triggerPx), tpsl: t.trigger.tpsl } };
}

const isTrigger = (order: OrderWire): boolean => 'trigger' in order.t;

/**
 * Take profits and stops grouped with a position or a parent order must only reduce: with
 * `normalTpsl` every order after the first (the parent), with `positionTpsl` all of them.
 */
function checkGrouping(action: OrderAction & { type: 'order' }): void {
  if (action.grouping === 'na') return;
  const children = action.grouping === 'normalTpsl' ? action.orders.slice(1) : action.orders;
  if (children.length === 0 || children.some((o) => !isTrigger(o) || !o.r)) {
    throw new ActionRefusedError('grouped take profits and stops must be reduce-only triggers');
  }
}

/** The order lines of an order action, in the order they are signed. */
export function orderLines(action: OrderAction & { type: 'order' }): OrderLine[] {
  checkGrouping(action);
  return action.orders.map((o) => ({
    market: String(o.a),
    side: o.b ? 'buy' : 'sell',
    price: units(o.p),
    size: units(o.s),
    reduceOnly: o.r,
  }));
}

/** The action written again in the SDK's field order. */
export function canonicalOrderAction(action: OrderAction): Packable {
  if (action.type === 'updateLeverage') {
    return { type: 'updateLeverage', asset: action.asset, isCross: action.isCross, leverage: action.leverage };
  }
  if (action.type === 'trailingStop') {
    const { retracement: back, activationPx } = action;
    return {
      type: 'trailingStop',
      asset: action.asset,
      isBuy: action.isBuy,
      sz: wire(action.sz),
      reduceOnly: action.reduceOnly,
      retracement: 'pct' in back ? { pct: `${wire(back.pct.slice(0, -1))}%` } : { px: wire(back.px) },
      activationPx: activationPx === null ? null : wire(activationPx),
    };
  }
  return {
    type: 'order',
    orders: action.orders.map((o) => ({
      a: o.a,
      b: o.b,
      p: wire(o.p),
      s: wire(o.s),
      r: o.r,
      t: orderTypeWire(o.t),
      c: o.c,
    })),
    grouping: action.grouping,
  };
}

/**
 * The cancel action written again. A scheduled cancel must fall at least 5 seconds ahead (the
 * venue's rule) and within a day; without a time it removes the schedule.
 */
export function canonicalCancelAction(action: CancelAction, now: Date): Packable {
  switch (action.type) {
    case 'cancel':
      return { type: 'cancel', cancels: action.cancels.map((c) => ({ a: c.a, o: c.o })) };
    case 'cancelByCloid':
      return { type: 'cancelByCloid', cancels: action.cancels.map((c) => ({ asset: c.asset, cloid: c.cloid })) };
    case 'scheduleCancel': {
      if (action.time === undefined) return { type: 'scheduleCancel' };
      const ahead = action.time - now.getTime();
      if (ahead < 5_000 || ahead > 86_400_000) {
        throw new ActionRefusedError('a scheduled cancel falls between 5 seconds and a day ahead');
      }
      return { type: 'scheduleCancel', time: action.time };
    }
  }
}
