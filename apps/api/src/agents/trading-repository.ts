import type { TradeOrderView } from '@defigents/api-contract';
import { decimal, type OrderIntent, type OrderMandate, type TradingOrderAlert } from '@defigents/core';
import {
  raiseAlert,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
} from '@defigents/db';
import { and, desc, eq, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';

const { tradeMandates, tradeOrders } = schema;

/**
 * Orders of managed wallets as the API writes them (Agents 3-6b): the intent, once; the engine
 * carries it out. A user's cancel is a request the engine acts on.
 */

type OrderRow = typeof tradeOrders.$inferSelect;

/** One order to write: its id (the venue's client id comes from it) and what it asks. */
export interface NewTradeOrder {
  readonly id: string;
  readonly intent: OrderIntent;
  /** The entry it is sent with, in the same action. */
  readonly parentId: string | null;
  /** The entry it waits for (a take profit step, a managed exit). */
  readonly managedBy: string | null;
  readonly leverage: number | null;
  /** `synthetic` for the exits the engine keeps itself. */
  readonly execution: 'native' | 'synthetic';
  /** Signed inside the order's mandate: the entry and what goes with it. */
  readonly inMandate: boolean;
}

export interface PlacedOrders {
  readonly walletId: string;
  readonly network: 'mainnet' | 'testnet';
  /** Null for orders that only reduce: they need none. */
  readonly mandate: OrderMandate | null;
  readonly orders: readonly NewTradeOrder[];
  readonly audit: AuditEvent;
  readonly alert: TradingOrderAlert | null;
}

const LIVE = ['pending', 'submitted', 'open', 'partially_filled', 'unknown'];
const RECENT_ORDERS = 50;
/** An order alert per mandate, never repeated. */
const ORDER_ALERT_COOLDOWN_S = 86_400;

type TypeFields = Pick<
  TradeOrderView,
  'type' | 'price' | 'triggerPrice' | 'postOnly' | 'trailing' | 'breakevenAfterBps' | 'closeAt'
>;

const NO_TYPE_FIELDS = {
  triggerPrice: null,
  postOnly: false,
  trailing: null,
  breakevenAfterBps: null,
  closeAt: null,
} as const;

function orderType(row: OrderRow): TypeFields {
  const type = row.orderType as OrderIntent['type'];
  switch (type.kind) {
    case 'limit':
      return { ...NO_TYPE_FIELDS, type: 'limit', price: type.price, postOnly: type.timeInForce === 'post-only' };
    case 'market':
      return { ...NO_TYPE_FIELDS, type: 'market', price: type.worstPrice };
    case 'trigger':
      return { ...NO_TYPE_FIELDS, type: type.trigger, price: type.worstPrice, triggerPrice: type.triggerPrice };
    case 'trailing':
      return {
        ...NO_TYPE_FIELDS,
        type: 'trailing',
        price: null,
        trailing: {
          unit: type.distance.unit,
          value: String(type.distance.value),
          activationPrice: type.activationPrice,
        },
      };
    case 'breakeven':
      return { ...NO_TYPE_FIELDS, type: 'breakeven', price: null, breakevenAfterBps: type.afterGainBps };
    case 'time-exit':
      // Stored as JSON: the time is its ISO text.
      return { ...NO_TYPE_FIELDS, type: 'time-exit', price: null, closeAt: new Date(type.at).toISOString() };
    case 'twap':
      throw new Error(`order type ${type.kind} is not placed by the API yet`);
  }
}

function between(from: Date | null, to: Date | null): number | null {
  return from === null || to === null ? null : Math.max(0, to.getTime() - from.getTime());
}

/** The stop a managed exit keeps on the venue now, from the engine's memory. */
function currentStop(row: OrderRow): string | null {
  const state = row.engineState as { stop?: unknown } | null;
  return typeof state?.stop === 'string' ? decimal(state.stop) : null;
}

export function tradeOrderView(row: OrderRow): TradeOrderView {
  return {
    id: row.id,
    market: row.market,
    side: row.side === 'sell' ? 'sell' : 'buy',
    // Numeric columns read back with all their scale: "0.002000…" is shown as "0.002".
    size: decimal(row.size),
    filled: decimal(row.filled),
    ...orderType(row),
    reduceOnly: row.reduceOnly,
    leverage: row.leverage,
    parentId: row.parentId,
    managedBy: row.managedBy,
    currentStop: currentStop(row),
    status: row.status as TradeOrderView['status'],
    reason: row.reason,
    cancelRequested: row.cancelRequestedAt !== null,
    sendMs: between(row.submittedAt, row.answeredAt),
    triggerMs: between(row.triggeredAt, row.submittedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class TradingRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The mandate, the orders, the audit and the alert in one transaction: all or nothing. */
  async place(ctx: TenantContext, placed: PlacedOrders): Promise<OrderRow[]> {
    const { walletId, network, mandate } = placed;
    return withTenant(this.#db, ctx, async (tx) => {
      if (mandate) {
        await tx.insert(tradeMandates).values({
          id: mandate.id,
          tenantId: ctx.tenantId,
          walletId,
          venue: mandate.venue,
          network,
          markets: mandate.markets,
          sides: [...mandate.sides],
          maxOrderNotional: mandate.maxOrderNotional,
          maxTotalNotional: mandate.maxTotalNotional,
          maxLeverage: mandate.maxLeverage,
          crossMargin: mandate.crossMargin,
          reduceOnly: mandate.reduceOnly,
          expiresAt: mandate.expiresAt,
          createdBy: ctx.userId ?? null,
        });
      }
      const rows: OrderRow[] = [];
      // Entries first: the exits point at them.
      for (const order of placed.orders) {
        const { intent } = order;
        const [row] = await tx
          .insert(tradeOrders)
          .values({
            id: order.id,
            tenantId: ctx.tenantId,
            walletId,
            venue: intent.venue,
            network,
            market: intent.market,
            side: intent.side,
            size: intent.size,
            orderType: intent.type,
            reduceOnly: intent.reduceOnly,
            leverage: order.leverage,
            execution: order.execution,
            parentId: order.parentId,
            managedBy: order.managedBy,
            mandateId: order.inMandate ? (mandate?.id ?? null) : null,
            createdBy: ctx.userId ?? null,
          })
          .returning();
        if (!row) throw new Error('order insert returned no row');
        rows.push(row);
      }
      await recordAudit(tx, ctx, placed.audit);
      if (placed.alert && mandate) {
        await raiseAlert(tx, placed.alert, {
          dedupKey: `order:${mandate.id}`,
          cooldownSeconds: ORDER_ALERT_COOLDOWN_S,
        });
      }
      return rows;
    });
  }

  /**
   * The wallet's orders, newest first. The stops the engine replaced while following the price are
   * left out: one trailing stop moves many times.
   */
  async orders(ctx: TenantContext, walletId: string): Promise<OrderRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(tradeOrders)
        .where(
          and(
            eq(tradeOrders.walletId, walletId),
            not(and(isNotNull(tradeOrders.triggeredAt), eq(tradeOrders.status, 'cancelled')) ?? sql`false`),
          ),
        )
        .orderBy(desc(tradeOrders.createdAt), desc(tradeOrders.id))
        .limit(RECENT_ORDERS),
    );
  }

  /**
   * Asks the engine to cancel a live order with what goes with it: the exits sent with it or
   * waiting for it, and the stops the engine keeps for those. The rows asked; none when nothing of
   * it is live (already final, or not of this wallet).
   */
  async requestCancel(ctx: TenantContext, walletId: string, orderId: string, audit: AuditEvent): Promise<OrderRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const family = new Set([orderId]);
      let frontier = [orderId];
      // An entry, its exits, their stops: three levels at most.
      for (let depth = 0; depth < 2 && frontier.length > 0; depth += 1) {
        const children = await tx
          .select({ id: tradeOrders.id })
          .from(tradeOrders)
          .where(
            and(
              eq(tradeOrders.walletId, walletId),
              or(inArray(tradeOrders.parentId, frontier), inArray(tradeOrders.managedBy, frontier)),
            ),
          );
        frontier = children.map((c) => c.id).filter((id) => !family.has(id));
        for (const id of frontier) family.add(id);
      }
      const rows = await tx
        .update(tradeOrders)
        .set({ cancelRequestedAt: new Date() })
        .where(
          and(
            eq(tradeOrders.walletId, walletId),
            inArray(tradeOrders.id, [...family]),
            inArray(tradeOrders.status, LIVE),
            isNull(tradeOrders.cancelRequestedAt),
          ),
        )
        .returning();
      if (rows.length > 0) await recordAudit(tx, ctx, audit);
      return rows;
    });
  }
}
