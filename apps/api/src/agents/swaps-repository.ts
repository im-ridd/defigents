import type { SwapOrderView } from '@defigents/api-contract';
import {
  decimal,
  LIVE_SWAP_STATUSES,
  SWAP_ORDER_KINDS,
  SWAP_ORDER_STATUSES,
  swapCancellable,
  type DecimalString,
  type SwapOrderKind,
  type SwapOrderStatus,
  type SwapTriggerKind,
} from '@defigents/core';
import {
  raiseSwapAlert,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
} from '@defigents/db';
import { and, count, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';

const { swapOrders, tradeMandates, latestPrices, assets, chains } = schema;

/**
 * Swaps of managed wallets as the API writes them (Agents 3-8b): the swap with its one-time mandate,
 * once; the engine carries it out. A user's cancel is a request the engine acts on.
 */

type SwapRow = typeof swapOrders.$inferSelect;

export interface NewSwap {
  readonly walletId: string;
  readonly chain: string;
  readonly sell: string;
  readonly buy: string;
  readonly amount: bigint;
  readonly minBuy: bigint;
  readonly quotedBuy: bigint;
  readonly slippageBps: number;
  readonly expiresAt: Date;
  /** A synthetic order (3-9): it waits armed for its price. */
  readonly order?: {
    readonly kind: SwapTriggerKind;
    readonly triggerPrice: DecimalString;
    readonly worstPrice: DecimalString;
  };
  readonly audit: (swapId: string, mandateId: string) => AuditEvent;
}

/** The newest price of an asset and its decimals, as the caps value a swap. */
export interface AssetPrice {
  readonly decimals: number | undefined;
  readonly usd: DecimalString | undefined;
  readonly logoUrl: string | undefined;
}

const RECENT_SWAPS = 50;
function statusOf(text: string): SwapOrderStatus {
  const status = SWAP_ORDER_STATUSES.find((s) => s === text);
  if (status === undefined) throw new Error(`unknown swap status in the database: ${text}`);
  return status;
}

function kindOf(text: string): SwapOrderKind {
  const kind = SWAP_ORDER_KINDS.find((k) => k === text);
  if (kind === undefined) throw new Error(`unknown swap kind in the database: ${text}`);
  return kind;
}

export function swapOrderView(row: SwapRow): SwapOrderView {
  const status = statusOf(row.status);
  return {
    id: row.id,
    chain: row.chain,
    sell: row.sellAsset,
    buy: row.buyAsset,
    amount: row.sellAmount,
    minBuy: row.minBuy,
    quotedBuy: row.quotedBuy,
    slippageBps: row.slippageBps,
    status,
    kind: kindOf(row.kind),
    triggerPrice: row.triggerPrice,
    worstPrice: row.worstPrice,
    triggeredAt: row.triggeredAt?.toISOString() ?? null,
    triggeredPrice: row.triggeredPrice,
    missedAt: row.missedAt?.toISOString() ?? null,
    provider: row.provider,
    txHash: row.txHash,
    approveTxHash: row.approveTxHash,
    reason: row.reason,
    cancellable: swapCancellable(status) && row.cancelRequestedAt === null,
    cancelRequested: row.cancelRequestedAt !== null,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

export class SwapsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The mandate, the swap, the audit and the alert in one transaction: all or nothing. */
  async place(ctx: TenantContext, swap: NewSwap): Promise<SwapRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [mandate] = await tx
        .insert(tradeMandates)
        .values({
          tenantId: ctx.tenantId,
          walletId: swap.walletId,
          kind: 'swap',
          venue: swap.chain,
          network: 'mainnet',
          sellAsset: swap.sell,
          buyAsset: swap.buy,
          maxSell: swap.amount.toString(),
          minBuy: swap.minBuy.toString(),
          expiresAt: swap.expiresAt,
          createdBy: ctx.userId ?? null,
        })
        .returning({ id: tradeMandates.id });
      if (!mandate) throw new Error('mandate insert returned no row');
      const [row] = await tx
        .insert(swapOrders)
        .values({
          tenantId: ctx.tenantId,
          walletId: swap.walletId,
          chain: swap.chain,
          sellAsset: swap.sell,
          buyAsset: swap.buy,
          sellAmount: swap.amount.toString(),
          minBuy: swap.minBuy.toString(),
          quotedBuy: swap.quotedBuy.toString(),
          slippageBps: swap.slippageBps,
          mandateId: mandate.id,
          expiresAt: swap.expiresAt,
          createdBy: ctx.userId ?? null,
          ...(swap.order
            ? {
                status: 'armed',
                kind: swap.order.kind,
                triggerPrice: swap.order.triggerPrice,
                worstPrice: swap.order.worstPrice,
              }
            : {}),
        })
        .returning();
      if (!row) throw new Error('swap insert returned no row');
      await recordAudit(tx, ctx, swap.audit(row.id, mandate.id));
      await raiseSwapAlert(tx, row.id, 'placed');
      return row;
    });
  }

  /** The wallet's swaps, newest first. */
  async list(ctx: TenantContext, walletId: string): Promise<SwapRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(swapOrders)
        .where(eq(swapOrders.walletId, walletId))
        .orderBy(desc(swapOrders.createdAt), desc(swapOrders.id))
        .limit(RECENT_SWAPS),
    );
  }

  /** Swaps of the wallet on their way. */
  live(ctx: TenantContext, walletId: string): Promise<number> {
    return this.#count(ctx, walletId, LIVE_SWAP_STATUSES);
  }

  /** Synthetic orders of the wallet waiting for their price. */
  armed(ctx: TenantContext, walletId: string): Promise<number> {
    return this.#count(ctx, walletId, ['armed']);
  }

  async #count(ctx: TenantContext, walletId: string, statuses: readonly SwapOrderStatus[]): Promise<number> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ n: count() })
        .from(swapOrders)
        .where(and(eq(swapOrders.walletId, walletId), inArray(swapOrders.status, [...statuses]))),
    );
    return row?.n ?? 0;
  }

  async swap(ctx: TenantContext, walletId: string, swapId: string): Promise<SwapRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(swapOrders)
        .where(and(eq(swapOrders.id, swapId), eq(swapOrders.walletId, walletId))),
    );
    return row;
  }

  /** Asks the engine to drop a swap not yet on its way; undefined when it is no longer cancellable. */
  async requestCancel(
    ctx: TenantContext,
    walletId: string,
    swapId: string,
    audit: AuditEvent,
  ): Promise<SwapRow | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(swapOrders)
        .set({ cancelRequestedAt: sql`now()`, updatedAt: sql`now()` })
        .where(
          and(
            eq(swapOrders.id, swapId),
            eq(swapOrders.walletId, walletId),
            inArray(swapOrders.status, ['armed', 'pending', 'approving']),
            isNull(swapOrders.cancelRequestedAt),
          ),
        )
        .returning();
      if (row) await recordAudit(tx, ctx, audit);
      return row;
    });
  }

  /** The names of chains, by id (a chain not in the catalog is left out). */
  async chainNames(chainIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.#db
      .select({ id: chains.id, name: chains.name })
      .from(chains)
      .where(inArray(chains.id, [...chainIds]));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** The newest price (not older than `since`) and the decimals of each asset. */
  async prices(assetIds: readonly string[], since: Date): Promise<Map<string, AssetPrice>> {
    const ids = [...assetIds];
    const known = await this.#db
      .select({ id: assets.id, decimals: assets.decimals, spam: assets.spam, logoUrl: assets.logoUrl })
      .from(assets)
      .where(inArray(assets.id, ids));
    const quoted = await this.#db
      .select({ id: latestPrices.assetId, usd: latestPrices.usd })
      .from(latestPrices)
      .where(and(inArray(latestPrices.assetId, ids), gte(latestPrices.ts, since)));
    const priced = new Map<string, AssetPrice>();
    for (const id of ids) {
      const asset = known.find((a) => a.id === id);
      const usd = quoted.find((q) => q.id === id)?.usd;
      priced.set(id, {
        decimals: asset?.decimals ?? undefined,
        usd: usd === undefined || asset?.spam === true ? undefined : decimal(usd),
        logoUrl: asset?.logoUrl ?? undefined,
      });
    }
    return priced;
  }
}
