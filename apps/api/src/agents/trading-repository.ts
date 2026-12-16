import type { FlattenView, TradeOrderView } from '@defigents/api-contract';
import {
  decimal,
  DEFAULT_LIQUIDATION_GUARD,
  type LiquidationGuard,
  type OrderIntent,
  type OrderMandate,
  type TradingOrderAlert,
} from '@defigents/core';
import {
  raiseAlert,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
} from '@defigents/db';
import { and, desc, eq, gte, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';

const { tradeMandates, tradeOrders, tradeFlattens, tradeFills, tradeFunding, liquidationGuards, managedWallets } =
  schema;

/**
 * Orders of managed wallets as the API writes them (Agents 3-6b): the intent, once; the engine
 * carries it out. A user's cancel is a request the engine acts on.
 */

type OrderRow = typeof tradeOrders.$inferSelect;
type FlattenRow = typeof tradeFlattens.$inferSelect;
export type FillRow = typeof tradeFills.$inferSelect;
export type FundingRow = typeof tradeFunding.$inferSelect;

/** What a flatten request is about: one wallet, or every active one of the workspace (Flatten all). */
export interface FlattenAsk {
  readonly walletId: string | null;
  readonly venue: string;
  readonly network: 'mainnet' | 'testnet';
  readonly audit: AuditEvent;
}

/** The guard as stored, and whether it is still the defaults (no row). */
export interface StoredGuard {
  readonly guard: LiquidationGuard;
  readonly defaults: boolean;
}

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
/** Fills read to rebuild the closed positions: far more than a wallet trades by hand for now. */
const HISTORY_FILLS = 20_000;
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
    origin: row.origin === 'flatten' || row.origin === 'guard' ? row.origin : 'user',
    sendMs: between(row.submittedAt, row.answeredAt),
    triggerMs: between(row.triggeredAt, row.submittedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function flattenView(row: FlattenRow): FlattenView {
  return {
    id: row.id,
    scope: row.scope === 'all' ? 'all' : 'wallet',
    status: row.status === 'done' || row.status === 'failed' ? row.status : 'open',
    positions: row.positions,
    closes: row.closes,
    reason: row.reason,
    requestedAt: row.requestedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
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
            not(
              and(
                isNotNull(tradeOrders.triggeredAt),
                eq(tradeOrders.status, 'cancelled'),
                eq(tradeOrders.origin, 'user'),
              ) ?? sql`false`,
            ),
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

  /**
   * Asks the engine to flatten one wallet, or every active one (Flatten all), with the audit in the
   * same transaction. A wallet already being flattened keeps its open request. The open requests.
   */
  async flatten(ctx: TenantContext, ask: FlattenAsk): Promise<FlattenRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const wallets = await tx
        .select({ id: managedWallets.id })
        .from(managedWallets)
        .where(
          and(
            eq(managedWallets.state, 'active'),
            isNotNull(managedWallets.evmAddress),
            ...(ask.walletId === null ? [] : [eq(managedWallets.id, ask.walletId)]),
          ),
        );
      if (wallets.length === 0) return [];
      const ids = wallets.map((w) => w.id);
      await tx
        .insert(tradeFlattens)
        .values(
          ids.map((walletId) => ({
            tenantId: ctx.tenantId,
            walletId,
            venue: ask.venue,
            network: ask.network,
            scope: ask.walletId === null ? 'all' : 'wallet',
            requestedBy: ctx.userId ?? null,
          })),
        )
        .onConflictDoNothing();
      await recordAudit(tx, ctx, ask.audit);
      return tx
        .select()
        .from(tradeFlattens)
        .where(
          and(
            inArray(tradeFlattens.walletId, ids),
            eq(tradeFlattens.venue, ask.venue),
            eq(tradeFlattens.network, ask.network),
            eq(tradeFlattens.status, 'open'),
          ),
        );
    });
  }

  /**
   * The wallet's fills on a venue, oldest first, and the funding it paid or received: what the
   * closed positions are rebuilt from (3-10e).
   */
  async history(
    ctx: TenantContext,
    walletId: string,
    venue: string,
    network: 'mainnet' | 'testnet',
  ): Promise<{ fills: FillRow[]; funding: FundingRow[] }> {
    return withTenant(this.#db, ctx, async (tx) => {
      const fills = await tx
        .select()
        .from(tradeFills)
        .where(and(eq(tradeFills.walletId, walletId), eq(tradeFills.venue, venue), eq(tradeFills.network, network)))
        .orderBy(tradeFills.at, tradeFills.fillId)
        .limit(HISTORY_FILLS);
      const funding = await tx
        .select()
        .from(tradeFunding)
        .where(
          and(eq(tradeFunding.walletId, walletId), eq(tradeFunding.venue, venue), eq(tradeFunding.network, network)),
        );
      return { fills, funding };
    });
  }

  /** Orders by id, of this wallet: those the history names. */
  async ordersByIds(ctx: TenantContext, walletId: string, ids: readonly string[]): Promise<OrderRow[]> {
    if (ids.length === 0) return [];
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(tradeOrders)
        .where(and(eq(tradeOrders.walletId, walletId), inArray(tradeOrders.id, [...ids]))),
    );
  }

  /** The wallet's open flatten, or its latest one if it ended after `since`. */
  async latestFlatten(
    ctx: TenantContext,
    walletId: string,
    venue: string,
    network: string,
    since: Date,
  ): Promise<FlattenRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(tradeFlattens)
        .where(
          and(
            eq(tradeFlattens.walletId, walletId),
            eq(tradeFlattens.venue, venue),
            eq(tradeFlattens.network, network),
            or(eq(tradeFlattens.status, 'open'), gte(tradeFlattens.finishedAt, since)),
          ),
        )
        .orderBy(desc(tradeFlattens.requestedAt))
        .limit(1),
    );
    return row;
  }

  async guard(ctx: TenantContext, walletId: string): Promise<StoredGuard> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx.select().from(liquidationGuards).where(eq(liquidationGuards.walletId, walletId)),
    );
    if (!row) return { guard: DEFAULT_LIQUIDATION_GUARD, defaults: true };
    const { enabled, alertBps, reduceBps, reducePercent } = row;
    return { guard: { enabled, alertBps, reduceBps, reducePercent }, defaults: false };
  }

  async saveGuard(ctx: TenantContext, walletId: string, guard: LiquidationGuard, audit: AuditEvent): Promise<void> {
    await withTenant(this.#db, ctx, async (tx) => {
      const values = { ...guard, updatedBy: ctx.userId ?? null, updatedAt: new Date() };
      await tx
        .insert(liquidationGuards)
        .values({ tenantId: ctx.tenantId, walletId, ...values })
        .onConflictDoUpdate({ target: liquidationGuards.walletId, set: values });
      await recordAudit(tx, ctx, audit);
    });
  }
}
