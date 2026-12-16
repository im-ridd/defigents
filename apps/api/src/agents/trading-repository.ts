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
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';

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
  readonly parentId: string | null;
  readonly leverage: number | null;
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

function orderType(row: OrderRow): Pick<TradeOrderView, 'type' | 'price' | 'triggerPrice' | 'postOnly'> {
  const type = row.orderType as OrderIntent['type'];
  switch (type.kind) {
    case 'limit':
      return { type: 'limit', price: type.price, triggerPrice: null, postOnly: type.timeInForce === 'post-only' };
    case 'market':
      return { type: 'market', price: type.worstPrice, triggerPrice: null, postOnly: false };
    case 'trigger':
      return { type: type.trigger, price: type.worstPrice, triggerPrice: type.triggerPrice, postOnly: false };
    case 'trailing':
    case 'twap':
      throw new Error(`order type ${type.kind} is not placed by the API yet`);
  }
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
    status: row.status as TradeOrderView['status'],
    reason: row.reason,
    cancelRequested: row.cancelRequestedAt !== null,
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
            execution: 'native',
            parentId: order.parentId,
            mandateId: mandate?.id ?? null,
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

  /** The wallet's orders, newest first. */
  async orders(ctx: TenantContext, walletId: string): Promise<OrderRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(tradeOrders)
        .where(eq(tradeOrders.walletId, walletId))
        .orderBy(desc(tradeOrders.createdAt), desc(tradeOrders.id))
        .limit(RECENT_ORDERS),
    );
  }

  /**
   * Asks the engine to cancel a live order and the exits sent with it; the rows asked, none when the
   * order is not live (already final, or not of this wallet).
   */
  async requestCancel(ctx: TenantContext, walletId: string, orderId: string, audit: AuditEvent): Promise<OrderRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const rows = await tx
        .update(tradeOrders)
        .set({ cancelRequestedAt: new Date() })
        .where(
          and(
            eq(tradeOrders.walletId, walletId),
            or(eq(tradeOrders.id, orderId), eq(tradeOrders.parentId, orderId)),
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
