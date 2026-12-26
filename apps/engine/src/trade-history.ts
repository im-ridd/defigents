import {
  decimal,
  type AssetId,
  type FillKind,
  type FillSource,
  type HistoryFill,
  type HistoryFunding,
} from '@defigents/core';
import { schema, type Transaction } from '@defigents/db';
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { orderTypeSchema } from './order-type.ts';
import type { OrderOrigin, VenueScope, WalletRef } from './store.ts';

/** What a wallet did on a market, as stored: for a live bot's books and for the messages (ADR 0055). */

const { tradeFills, tradeFunding, tradeOrders } = schema;

const ORIGINS: ReadonlySet<string> = new Set<OrderOrigin>(['user', 'flatten', 'guard', 'bot']);

export interface MarketHistory {
  /** Oldest first. */
  readonly fills: readonly HistoryFill[];
  readonly funding: readonly HistoryFunding[];
}

export function fillKindOf(kind: string): FillKind {
  return kind === 'liquidation' || kind === 'adl' ? kind : 'trade';
}

/** The wallet's trades and funding on a market, all of them or from a date on. */
export async function marketHistory(
  tx: Transaction,
  ref: WalletRef,
  scope: VenueScope,
  market: string,
  since?: Date,
): Promise<MarketHistory> {
  const of = (table: typeof tradeFills | typeof tradeFunding) =>
    and(
      eq(table.walletId, ref.walletId),
      eq(table.venue, scope.venue),
      eq(table.network, scope.network),
      eq(table.market, market),
      since === undefined ? undefined : gte(table.at, since),
    );
  const fills = await tx
    .select()
    .from(tradeFills)
    .where(of(tradeFills))
    .orderBy(asc(tradeFills.at), asc(tradeFills.fillId));
  const funding = await tx
    .select({ market: tradeFunding.market, at: tradeFunding.at, amount: tradeFunding.amount })
    .from(tradeFunding)
    .where(of(tradeFunding));
  return {
    fills: fills.map((row) => ({
      id: row.fillId,
      market: row.market as AssetId,
      side: row.side === 'sell' ? 'sell' : 'buy',
      size: decimal(row.size),
      price: decimal(row.price),
      fee: decimal(row.fee),
      at: row.at,
      orderId: row.orderId ?? undefined,
      kind: fillKindOf(row.kind),
      closedPnl: decimal(row.closedPnl),
    })),
    funding: funding.map((f) => ({ market: f.market as AssetId, at: f.at, amount: decimal(f.amount) })),
  };
}

/** What orders tell of the trades they made: who placed them, their type, the managed exit they worked for. */
export async function fillSources(tx: Transaction, ids: readonly string[]): Promise<Map<string, FillSource>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: tradeOrders.id,
      origin: tradeOrders.origin,
      type: tradeOrders.orderType,
      managedBy: tradeOrders.managedBy,
    })
    .from(tradeOrders)
    .where(inArray(tradeOrders.id, [...ids]));
  const managerIds = [...new Set(rows.flatMap((r) => (r.managedBy === null ? [] : [r.managedBy])))];
  const managers =
    managerIds.length === 0
      ? []
      : await tx
          .select({ id: tradeOrders.id, type: tradeOrders.orderType })
          .from(tradeOrders)
          .where(inArray(tradeOrders.id, managerIds));
  const kinds = new Map(managers.map((m) => [m.id, orderTypeSchema.parse(m.type).kind]));
  const result = new Map<string, FillSource>();
  for (const row of rows) {
    const type = orderTypeSchema.parse(row.type);
    result.set(row.id, {
      origin: ORIGINS.has(row.origin) ? (row.origin as OrderOrigin) : 'user',
      type: type.kind,
      trigger: type.kind === 'trigger' ? type.trigger : null,
      manager: row.managedBy === null ? null : (kinds.get(row.managedBy) ?? null),
    });
  }
  return result;
}
