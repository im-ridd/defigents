import { z } from 'zod';
import { parseUnits, wireDecimal } from '../decimal.ts';
import type { Packable } from '../hyperliquid/msgpack.ts';
import type { Judged } from '../context.ts';

/**
 * Pacifica's actions as callers send them (`type` as signed, `data` as posted), and as the signer
 * writes them again. Only what Agents uses. Left out on purpose: market orders, whose price the
 * exchange decides (an immediate limit order takes their place); sending funds to another account,
 * vaults and spot; exits that could open a position.
 */

const decimalText = z
  .string()
  .max(40)
  .refine((text) => (parseUnits(text) ?? 0n) > 0n, 'a positive decimal');
/** Perp markets only: the exchange writes spot pairs with a dash (`SOL-USDC`). */
const symbol = z.string().regex(/^[A-Za-z0-9]{1,24}$/u);
const side = z.enum(['bid', 'ask']);
/** Required: an order without our client id could not be found again after an unanswered send. */
const clientOrderId = z.uuid();

const exit = z.strictObject({
  stop_price: decimalText,
  /** Without it the exit is a market order once triggered. */
  limit_price: decimalText.optional(),
  client_order_id: clientOrderId,
  trigger_price_type: z.enum(['mark_price', 'last_trade_price', 'mid_price']).optional(),
});
/** Without an amount the exit covers the whole position. */
const sizedExit = exit.extend({ amount: decimalText.optional() });

const createOrder = z.strictObject({
  symbol,
  side,
  price: decimalText,
  amount: decimalText,
  tif: z.enum(['GTC', 'IOC', 'ALO']),
  reduce_only: z.boolean(),
  client_order_id: clientOrderId,
  take_profit: exit.optional(),
  stop_loss: exit.optional(),
});
const createStopOrder = z.strictObject({ symbol, side, reduce_only: z.literal(true), stop_order: sizedExit });
const setPositionExits = z
  .strictObject({ symbol, side, take_profit: sizedExit.optional(), stop_loss: sizedExit.optional() })
  .refine((d) => d.take_profit !== undefined || d.stop_loss !== undefined, 'a take profit or a stop');
const updateLeverage = z.strictObject({ symbol, leverage: z.number().int().min(1).max(100) });
const updateMarginMode = z.strictObject({ symbol, is_isolated: z.boolean() });

/**
 * The exchange's own trailing stop (ADR 0058), only to close: of its strategies no other is signed,
 * for they may open positions.
 */
const trailingStop = z.strictObject({
  strategy_type: z.literal('trailing_stop'),
  params: z
    .strictObject({
      symbol,
      side,
      direction: z.literal('exit'),
      size_mode: z.literal('defined'),
      amount: decimalText,
      trail_bps: z.number().int().min(1).max(9999).optional(),
      trail_value: decimalText.optional(),
      trigger_price_type: z.literal('mark'),
      child_order_type: z.literal('market'),
      activation_price: decimalText.optional(),
      reduce_only: z.literal(true),
      slippage_percent: decimalText.optional(),
      purpose: z.literal('position_exit').optional(),
      position_id: z.uuid().optional(),
    })
    .refine((p) => (p.trail_bps === undefined) !== (p.trail_value === undefined), 'one distance')
    .refine((p) => (p.purpose === undefined) === (p.position_id === undefined), 'a position with its purpose'),
});

export const pacificaOrderSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create_order_strategy'), data: trailingStop }),
  z.strictObject({ type: z.literal('create_order'), data: createOrder }),
  z.strictObject({ type: z.literal('create_stop_order'), data: createStopOrder }),
  z.strictObject({ type: z.literal('set_position_tpsl'), data: setPositionExits }),
  z.strictObject({ type: z.literal('update_leverage'), data: updateLeverage }),
  z.strictObject({ type: z.literal('update_margin_mode'), data: updateMarginMode }),
]);

/** One order, by the exchange's id or by ours. */
const cancelled = z.union([
  z.strictObject({ symbol, order_id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
  z.strictObject({ symbol, client_order_id: clientOrderId }),
]);
export const pacificaCancelSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('cancel_order'), data: cancelled }),
  z.strictObject({ type: z.literal('cancel_stop_order'), data: cancelled }),
  z.strictObject({ type: z.literal('cancel_order_strategy'), data: z.strictObject({ strategy_id: z.uuid() }) }),
]);

export type PacificaOrder = z.infer<typeof pacificaOrderSchema>;
export type PacificaCancel = z.infer<typeof pacificaCancelSchema>;
type Exit = z.infer<typeof sizedExit>;

/** An action as signed and as answered: its operation type and its data. */
export interface PacificaAction {
  type: string;
  data: Readonly<Record<string, Packable>>;
}

const wire = (text: string): string => wireDecimal(text) ?? '0';
const units = (text: string): bigint => parseUnits(text) ?? 0n;

function exitWire(value: Exit): Readonly<Record<string, Packable>> {
  return {
    stop_price: wire(value.stop_price),
    client_order_id: value.client_order_id,
    ...(value.limit_price === undefined ? {} : { limit_price: wire(value.limit_price) }),
    ...(value.trigger_price_type === undefined ? {} : { trigger_price_type: value.trigger_price_type }),
    ...(value.amount === undefined ? {} : { amount: wire(value.amount) }),
  };
}

function exitsWire(data: {
  take_profit?: Exit | undefined;
  stop_loss?: Exit | undefined;
}): Readonly<Record<string, Packable>> {
  return {
    ...(data.take_profit === undefined ? {} : { take_profit: exitWire(data.take_profit) }),
    ...(data.stop_loss === undefined ? {} : { stop_loss: exitWire(data.stop_loss) }),
  };
}

function trailingWire({ params: p }: z.infer<typeof trailingStop>): Readonly<Record<string, Packable>> {
  return {
    strategy_type: 'trailing_stop',
    params: {
      symbol: p.symbol,
      side: p.side,
      direction: p.direction,
      size_mode: p.size_mode,
      amount: wire(p.amount),
      trigger_price_type: p.trigger_price_type,
      child_order_type: p.child_order_type,
      reduce_only: true,
      ...(p.trail_bps === undefined ? {} : { trail_bps: p.trail_bps }),
      ...(p.trail_value === undefined ? {} : { trail_value: wire(p.trail_value) }),
      ...(p.activation_price === undefined ? {} : { activation_price: wire(p.activation_price) }),
      ...(p.slippage_percent === undefined ? {} : { slippage_percent: wire(p.slippage_percent) }),
      ...(p.position_id === undefined ? {} : { purpose: 'position_exit', position_id: p.position_id }),
    },
  };
}

/** The order action written again from what was checked, without a field the signer does not know. */
export function canonicalPacificaOrder(action: PacificaOrder): PacificaAction {
  const { type, data } = action;
  switch (type) {
    case 'create_order':
      return {
        type,
        data: {
          symbol: data.symbol,
          side: data.side,
          price: wire(data.price),
          amount: wire(data.amount),
          tif: data.tif,
          reduce_only: data.reduce_only,
          client_order_id: data.client_order_id,
          ...exitsWire(data),
        },
      };
    case 'create_stop_order':
      return {
        type,
        data: { symbol: data.symbol, side: data.side, reduce_only: true, stop_order: exitWire(data.stop_order) },
      };
    case 'set_position_tpsl':
      return { type, data: { symbol: data.symbol, side: data.side, ...exitsWire(data) } };
    case 'create_order_strategy':
      return { type, data: trailingWire(data) };
    case 'update_leverage':
      return { type, data: { symbol: data.symbol, leverage: data.leverage } };
    case 'update_margin_mode':
      return { type, data: { symbol: data.symbol, is_isolated: data.is_isolated } };
  }
}

export function canonicalPacificaCancel({ type, data }: PacificaCancel): PacificaAction {
  if ('strategy_id' in data) return { type, data: { strategy_id: data.strategy_id } };
  const id = 'order_id' in data ? { order_id: data.order_id } : { client_order_id: data.client_order_id };
  return { type, data: { symbol: data.symbol, ...id } };
}

/**
 * What the policy judges. Take profits and stops only close a position, so they count as orders that
 * reduce. Changing the margin mode is judged like a leverage change: isolated always fits, cross
 * needs a mandate that allows it.
 */
export function judgedPacifica(action: PacificaOrder): Judged {
  const { type, data } = action;
  switch (type) {
    case 'create_order': {
      const line = {
        market: data.symbol,
        side: data.side === 'bid' ? ('buy' as const) : ('sell' as const),
        price: units(data.price),
        size: units(data.amount),
        reduceOnly: data.reduce_only,
      };
      return { kind: 'orders', lines: [line] };
    }
    case 'create_stop_order':
    case 'set_position_tpsl':
    case 'create_order_strategy':
      return { kind: 'orders', lines: [] };
    case 'update_leverage':
      return { kind: 'leverage', market: data.symbol, leverage: data.leverage, cross: false };
    case 'update_margin_mode':
      return { kind: 'leverage', market: data.symbol, leverage: 1, cross: !data.is_isolated };
  }
}
