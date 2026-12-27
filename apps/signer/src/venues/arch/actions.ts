import { z } from 'zod';
import type { Judged } from '../context.ts';
import { notionalUnits, SCALE } from '../decimal.ts';
import { AUSD_DECIMALS } from './network.ts';

/**
 * Arch's actions as callers send them (ADR 0060). Left out on purpose: orders without a worst price,
 * fees to builders, quotes, taking margin out of a position, and any account but the wallet's own.
 */

const count = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const upTo = (max: number) => z.number().int().min(0).max(max);
/** The exchange takes no price over 2^40. */
const price = z
  .number()
  .int()
  .positive()
  .max(2 ** 40);
const market = { market: upTo(0xffff), lots_per_unit: count };

const orderFields = {
  ...market,
  side: z.enum(['buy', 'sell']),
  lots: count,
  limit_price: price,
  /** Collateral set aside for the position, in units of 10^-6; zero for cross margin. */
  isolated_margin: upTo(Number.MAX_SAFE_INTEGER),
  expires_at_ms: count,
};
const trigger = z.strictObject({ type: z.literal('trigger'), trigger_price: price, above: z.boolean() });
const limit = z.strictObject({ type: z.literal('limit') });

export const archOrderSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('arch-order'),
    ...orderFields,
    kind: z.discriminatedUnion('type', [z.strictObject({ type: z.literal('market') }), limit, trigger]),
    reduce_only: z.boolean(),
  }),
  /** It opens: its take profit and stop only close what it filled. Zero for one that is not there. */
  z.strictObject({
    type: z.literal('arch-order-with-exits'),
    ...orderFields,
    kind: z.discriminatedUnion('type', [limit, trigger]),
    take_profit: upTo(2 ** 40),
    stop_loss: upTo(2 ** 40),
  }),
  /** More collateral for an isolated position: it only moves its liquidation further away. */
  z.strictObject({ type: z.literal('arch-margin'), ...market, delta: count }),
  z.strictObject({ type: z.literal('arch-leverage'), ...market, leverage: z.number().int().min(1).max(100) }),
]);

/** The exchange names an order by its own id only. */
export const archCancelSchema = z.strictObject({ type: z.literal('arch-cancel'), order_id: count });

export type ArchOrder = z.infer<typeof archOrderSchema>;
export type ArchCancel = z.infer<typeof archCancelSchema>;
type Entry = Extract<ArchOrder, { type: 'arch-order' | 'arch-order-with-exits' }>;

const ONE = 10n ** BigInt(SCALE);
/** Units of 10^-18 in one unit of aUSD. */
const AUSD_UNIT = 10n ** BigInt(SCALE - AUSD_DECIMALS);
const divideUp = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/**
 * The market as mandates name it: its id and how many lots make a coin. The exchange counts in lots, so
 * a caller that lied about their size would name a market no mandate has.
 */
export const archMarketRef = (m: { market: number; lots_per_unit: number }): string =>
  `${String(m.market)}:${String(m.lots_per_unit)}`;

/** The entry's leverage at its worst price, in hundredths rounded up; without margin of its own it is cross. */
function judgedLeverage(order: Entry, notional: bigint): Judged {
  const at = { kind: 'leverage' as const, market: archMarketRef(order) };
  if (order.isolated_margin === 0) return { ...at, leverage: 1, cross: true };
  const margin = BigInt(order.isolated_margin) * AUSD_UNIT;
  return { ...at, leverage: Number(divideUp(notional * 100n, margin)) / 100, cross: false };
}

function judgedEntry(order: Entry): Judged[] {
  const reduceOnly = order.type === 'arch-order' && order.reduce_only;
  if (reduceOnly) return [{ kind: 'orders', lines: [] }];
  const perCoin = BigInt(order.lots_per_unit);
  const line = {
    market: archMarketRef(order),
    side: order.side,
    price: BigInt(order.limit_price) * perCoin * AUSD_UNIT,
    size: divideUp(BigInt(order.lots) * ONE, perCoin),
    reduceOnly,
  };
  return [judgedLeverage(order, notionalUnits(line.price, line.size)), { kind: 'orders', lines: [line] }];
}

/** What the policy judges, an entry's leverage before its value. */
export function judgedArch(action: ArchOrder): Judged[] {
  switch (action.type) {
    case 'arch-order':
    case 'arch-order-with-exits':
      return judgedEntry(action);
    case 'arch-margin':
      return [{ kind: 'orders', lines: [] }];
    case 'arch-leverage':
      return [{ kind: 'leverage', market: archMarketRef(action), leverage: action.leverage, cross: false }];
  }
}
