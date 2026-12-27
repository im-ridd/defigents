import {
  decimal,
  DEFAULT_LIQUIDATION_GUARD,
  ORDER_STATUSES,
  type AssetId,
  type LiquidationGuard,
  type ChainId,
  type ManagedState,
  type Order,
  type OrderStatus,
  type OurOrders,
  type OwnedFill,
  type VenuePositionRecord,
} from '@defigents/core';
import { raiseAlert, recordAudit, schema, withTenant, type Database, type Transaction } from '@defigents/db';
import { and, asc, count, eq, gte, inArray, isNull, max, or, sql } from 'drizzle-orm';
import { managedStateOf, orderTypeSchema } from './order-type.ts';
import type {
  Cursors,
  EngineOrder,
  EngineStore,
  EngineWallet,
  FlattenEnd,
  FlattenRequest,
  ForeignActivity,
  GuardView,
  KeyNotice,
  LiquidationNotice,
  MissedStopNotice,
  OrderOrigin,
  ReconcileWrite,
  SeenIds,
  SendTimes,
  StoredOrder,
  TradeEvent,
  UnansweredOrder,
  VenueScope,
  WalletRef,
} from './store.ts';
import { fillKindOf } from './trade-history.ts';
import { tellEnded, tellTrades, type NewFill } from './trade-news.ts';
import { walletName } from './wallet-name.ts';

const {
  tradeOrders: orders,
  tradeFills: fills,
  tradePositions: positions,
  tradeFunding: funding,
  tradeEvents: events,
  tradeFlattens: flattens,
  liquidationGuards: guards,
} = schema;

const LIVE: readonly OrderStatus[] = ['pending', 'submitted', 'open', 'partially_filled', 'unknown'];
const STATUSES: ReadonlySet<string> = new Set(ORDER_STATUSES);
/** One alert per wallet and venue an hour at most, however many reconciliations see the same thing. */
const FOREIGN_ALERT_COOLDOWN_S = 3600;
/** A position near liquidation is told again at most every half hour... */
const NEAR_ALERT_COOLDOWN_S = 1800;
/** ...and each reduction once (they come at most every two minutes). */
/** A close that fails again and again is told every ten minutes. */
const MISSED_STOP_COOLDOWN_S = 600;
const REDUCE_ALERT_COOLDOWN_S = 60;
/** A trading key that is not renewed is told once a day. */
const KEY_ALERT_COOLDOWN_S = 86_400;
const ORIGINS: ReadonlySet<string> = new Set<OrderOrigin>(['user', 'flatten', 'guard', 'bot']);

type OrderRow = typeof orders.$inferSelect & { fillIds: string[] | null };

function statusOf(text: string): OrderStatus {
  if (!STATUSES.has(text)) throw new Error(`unknown order status in the database: ${text}`);
  return text as OrderStatus;
}

function originOf(text: string): OrderOrigin {
  if (!ORIGINS.has(text)) throw new Error(`unknown order origin in the database: ${text}`);
  return text as OrderOrigin;
}

function storedOf(row: OrderRow): StoredOrder {
  const order: Order = {
    id: row.id,
    intent: {
      venue: row.venue as ChainId,
      market: row.market as AssetId,
      side: row.side === 'sell' ? 'sell' : 'buy',
      size: decimal(row.size),
      type: orderTypeSchema.parse(row.orderType),
      reduceOnly: row.reduceOnly,
      bot: row.botId,
    },
    execution: row.execution === 'synthetic' ? 'synthetic' : 'native',
    status: statusOf(row.status),
    filled: decimal(row.filled),
    fillIds: row.fillIds ?? [],
    venueOrderId: row.venueOrderId,
    sentAs: row.sentAs,
    reason: row.reason,
    sendBy: row.sendBy,
    updatedAt: row.updatedAt,
  };
  return {
    order,
    origin: originOf(row.origin),
    parentId: row.parentId,
    mandateId: row.mandateId,
    leverage: row.leverage,
    crossMargin: row.crossMargin,
    cancelRequested: row.cancelRequestedAt !== null,
    submittedAt: row.submittedAt,
    managedBy: row.managedBy,
    replaces: row.replaces,
    engineState: managedStateOf(row.engineState),
    botId: row.botId,
  };
}

/** Qualified by hand: inside a select of one table Drizzle writes `"id"` alone, which the subquery would take as its own. */
const fillIdsOf = sql<string[]>`coalesce((SELECT array_agg(f.fill_id ORDER BY f.at) FROM trade_fills f
  WHERE f.order_id = "trade_orders"."id"), '{}')`;

function inScope(ref: WalletRef, scope: VenueScope) {
  return and(eq(orders.walletId, ref.walletId), eq(orders.venue, scope.venue), eq(orders.network, scope.network));
}

/** Events with a `once` key are recorded only the first time on a venue; returns how many were new. */
async function insertEvents(
  tx: Transaction,
  ref: WalletRef,
  scope: VenueScope,
  list: readonly TradeEvent[],
): Promise<number> {
  let added = 0;
  for (const event of list) {
    if (event.once !== undefined) {
      const [seen] = await tx
        .select({ id: events.id })
        .from(events)
        .where(
          and(
            eq(events.walletId, ref.walletId),
            eq(events.venue, scope.venue),
            eq(events.network, scope.network),
            eq(events.kind, event.kind),
            sql`${events.details} ->> 'once' = ${event.once}`,
          ),
        )
        .limit(1);
      if (seen) continue;
    }
    await tx.insert(events).values({
      tenantId: ref.tenantId,
      walletId: ref.walletId,
      venue: scope.venue,
      network: scope.network,
      orderId: event.orderId,
      kind: event.kind,
      details: event.once === undefined ? event.details : { ...event.details, once: event.once },
    });
    added += 1;
  }
  return added;
}

async function updateOrders(tx: Transaction, ref: WalletRef, list: readonly Order[], times: SendTimes = {}) {
  for (const order of list) {
    await tx
      .update(orders)
      .set({
        status: order.status,
        filled: order.filled,
        venueOrderId: order.venueOrderId,
        sentAs: order.sentAs,
        reason: order.reason,
        sendBy: order.sendBy,
        updatedAt: order.updatedAt,
        ...(times.submittedAt === undefined ? {} : { submittedAt: times.submittedAt }),
        ...(times.answeredAt === undefined ? {} : { answeredAt: times.answeredAt }),
      })
      .where(and(eq(orders.id, order.id), eq(orders.walletId, ref.walletId)));
  }
}

/** Stores the trades read; returns the ones not known yet. */
async function insertFills(
  tx: Transaction,
  ref: WalletRef,
  scope: VenueScope,
  list: readonly OwnedFill[],
): Promise<NewFill[]> {
  if (list.length === 0) return [];
  const added = await tx
    .insert(fills)
    .values(
      list.map(({ fill, orderId }) => ({
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        venue: scope.venue,
        network: scope.network,
        fillId: fill.id,
        orderId,
        venueOrderId: fill.venueOrderId,
        market: fill.market,
        side: fill.side,
        size: fill.size,
        price: fill.price,
        fee: fill.fee,
        closedPnl: fill.closedPnl,
        kind: fill.kind,
        at: fill.at,
      })),
    )
    .onConflictDoNothing()
    .returning({ fillId: fills.fillId, orderId: fills.orderId, market: fills.market, kind: fills.kind });
  return added.map((f) => ({ ...f, kind: fillKindOf(f.kind) }));
}

async function insertEngineOrders(
  tx: Transaction,
  ref: WalletRef,
  scope: VenueScope,
  list: readonly EngineOrder[],
): Promise<void> {
  await tx.insert(orders).values(
    list.map(({ order, managedBy, origin, triggeredAt, parentId, leverage, mandateId, botId }) => ({
      id: order.id,
      tenantId: ref.tenantId,
      walletId: ref.walletId,
      venue: scope.venue,
      network: scope.network,
      market: order.intent.market,
      side: order.intent.side,
      size: order.intent.size,
      orderType: order.intent.type,
      reduceOnly: order.intent.reduceOnly,
      execution: order.execution,
      status: order.status,
      managedBy,
      origin,
      triggeredAt,
      parentId: parentId ?? null,
      leverage: leverage ?? null,
      mandateId: mandateId ?? null,
      botId: botId ?? null,
      createdAt: order.updatedAt,
      updatedAt: order.updatedAt,
    })),
  );
}

/** The order of each of these trades, for those stored with one. */
async function storedOwners(
  tx: Transaction,
  ref: WalletRef,
  scope: VenueScope,
  fillIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (fillIds.length === 0) return new Map();
  const rows = await tx
    .select({ fillId: fills.fillId, orderId: fills.orderId })
    .from(fills)
    .where(
      and(
        eq(fills.walletId, ref.walletId),
        eq(fills.venue, scope.venue),
        eq(fills.network, scope.network),
        inArray(fills.fillId, [...fillIds]),
      ),
    );
  return new Map(rows.flatMap((r) => (r.orderId === null ? [] : [[r.fillId, r.orderId] as const])));
}

/** Pauses the wallet; false when it was paused already. */
async function pauseWallet(tx: Transaction, ref: WalletRef): Promise<boolean> {
  const { managedWallets } = schema;
  const now = new Date();
  const paused = await tx
    .update(managedWallets)
    .set({ pausedAt: now, updatedAt: now })
    .where(and(eq(managedWallets.id, ref.walletId), isNull(managedWallets.pausedAt)))
    .returning({ id: managedWallets.id });
  return paused.length > 0;
}

function guardOf(row: typeof guards.$inferSelect | undefined): LiquidationGuard {
  if (!row) return DEFAULT_LIQUIDATION_GUARD;
  return {
    enabled: row.enabled,
    alertBps: row.alertBps,
    reduceBps: row.reduceBps,
    reducePercent: row.reducePercent,
  };
}

function positionOf(r: typeof positions.$inferSelect): VenuePositionRecord {
  return {
    market: r.market as AssetId,
    size: decimal(r.size),
    entryPrice: r.entryPrice === null ? null : decimal(r.entryPrice),
    liquidationPrice: r.liquidationPrice === null ? null : decimal(r.liquidationPrice),
    leverage: r.leverage ?? 1,
  };
}

export class PostgresEngineStore implements EngineStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async wallet(ref: WalletRef): Promise<EngineWallet | undefined> {
    const { managedWallets, agentsActivations, archAccounts } = schema;
    const [row] = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({
          name: managedWallets.name,
          evmAddress: managedWallets.evmAddress,
          solanaAddress: managedWallets.solanaAddress,
          archAddress: archAccounts.address,
          state: managedWallets.state,
          walletPausedAt: managedWallets.pausedAt,
          allPausedAt: agentsActivations.pausedAt,
        })
        .from(managedWallets)
        .leftJoin(agentsActivations, eq(agentsActivations.tenantId, managedWallets.tenantId))
        .leftJoin(archAccounts, eq(archAccounts.walletId, managedWallets.id))
        .where(eq(managedWallets.id, ref.walletId)),
    );
    if (row?.state !== 'active' || (row.evmAddress === null && row.solanaAddress === null)) return undefined;
    const paused = row.walletPausedAt !== null || (row.allPausedAt ?? null) !== null;
    const { name, solanaAddress, archAddress } = row;
    return { ...ref, name, evmAddress: row.evmAddress?.toLowerCase() ?? null, solanaAddress, archAddress, paused };
  }

  async liveOrders(ref: WalletRef, scope: VenueScope): Promise<StoredOrder[]> {
    const rows = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({ row: orders, fillIds: fillIdsOf })
        .from(orders)
        .where(and(inScope(ref, scope), inArray(orders.status, [...LIVE])))
        .orderBy(asc(orders.createdAt), asc(orders.id)),
    );
    return rows.map((r) => storedOf({ ...r.row, fillIds: r.fillIds }));
  }

  async ordersByIds(ref: WalletRef, ids: readonly string[]): Promise<StoredOrder[]> {
    if (ids.length === 0) return [];
    const rows = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({ row: orders, fillIds: fillIdsOf })
        .from(orders)
        .where(and(eq(orders.walletId, ref.walletId), inArray(orders.id, [...ids]))),
    );
    return rows.map((r) => storedOf({ ...r.row, fillIds: r.fillIds }));
  }

  async knownOrders(ref: WalletRef, scope: VenueScope, { ids, venueOrderIds, fillIds }: SeenIds): Promise<OurOrders> {
    const matches = [
      ...(ids.length > 0 ? [inArray(orders.id, [...ids])] : []),
      ...(venueOrderIds.length > 0
        ? [inArray(orders.venueOrderId, [...venueOrderIds]), inArray(orders.sentAs, [...venueOrderIds])]
        : []),
    ];
    return withTenant(this.#db, ref, async (tx) => {
      const rows =
        matches.length === 0
          ? []
          : await tx
              .select({ id: orders.id, venueOrderId: orders.venueOrderId, sentAs: orders.sentAs })
              .from(orders)
              .where(and(inScope(ref, scope), or(...matches)));
      return {
        ids: new Set(rows.map((r) => r.id)),
        byVenueId: new Map(
          rows.flatMap(({ id, venueOrderId, sentAs }) =>
            [venueOrderId, sentAs].flatMap((known) => (known === null ? [] : [[known, id] as const])),
          ),
        ),
        byFillId: await storedOwners(tx, ref, scope, fillIds),
      };
    });
  }

  async cursors(ref: WalletRef, scope: VenueScope): Promise<Cursors> {
    return withTenant(this.#db, ref, async (tx) => {
      const scoped = (table: typeof fills | typeof funding | typeof positions) =>
        and(eq(table.walletId, ref.walletId), eq(table.venue, scope.venue), eq(table.network, scope.network));
      const [lastFill] = await tx
        .select({ at: max(fills.at) })
        .from(fills)
        .where(scoped(fills));
      const [lastFunding] = await tx
        .select({ at: max(funding.at) })
        .from(funding)
        .where(scoped(funding));
      const [held] = await tx.select({ n: count() }).from(positions).where(scoped(positions));
      return {
        lastFillAt: lastFill?.at ?? undefined,
        lastFundingAt: lastFunding?.at ?? undefined,
        positions: held?.n ?? 0,
      };
    });
  }

  async sentSince(ref: WalletRef, since: Date): Promise<number> {
    const [row] = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({ n: count() })
        .from(orders)
        .where(and(eq(orders.walletId, ref.walletId), gte(orders.submittedAt, since))),
    );
    return row?.n ?? 0;
  }

  async saveOrders(ref: WalletRef, list: readonly Order[], times?: SendTimes): Promise<void> {
    if (list.length === 0) return;
    await withTenant(this.#db, ref, async (tx) => {
      await updateOrders(tx, ref, list, times);
      await tellEnded(tx, ref, list);
    });
  }

  async addOrders(ref: WalletRef, scope: VenueScope, list: readonly EngineOrder[]): Promise<void> {
    if (list.length === 0) return;
    await withTenant(this.#db, ref, (tx) => insertEngineOrders(tx, ref, scope, list));
  }

  async saveManagedState(ref: WalletRef, orderId: string, state: ManagedState): Promise<void> {
    await withTenant(this.#db, ref, (tx) =>
      tx
        .update(orders)
        .set({ engineState: state })
        .where(and(eq(orders.id, orderId), eq(orders.walletId, ref.walletId))),
    );
  }

  async requestCancels(ref: WalletRef, orderIds: readonly string[]): Promise<void> {
    if (orderIds.length === 0) return;
    await withTenant(this.#db, ref, (tx) =>
      tx
        .update(orders)
        .set({ cancelRequestedAt: new Date() })
        .where(
          and(
            eq(orders.walletId, ref.walletId),
            inArray(orders.id, [...orderIds]),
            inArray(orders.status, [...LIVE]),
            isNull(orders.cancelRequestedAt),
          ),
        ),
    );
  }

  async managedOrders(ref: WalletRef, managerIds: readonly string[]): Promise<StoredOrder[]> {
    if (managerIds.length === 0) return [];
    const rows = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({ row: orders, fillIds: fillIdsOf })
        .from(orders)
        .where(and(eq(orders.walletId, ref.walletId), inArray(orders.managedBy, [...managerIds])))
        .orderBy(asc(orders.createdAt), asc(orders.id)),
    );
    return rows.map((r) => storedOf({ ...r.row, fillIds: r.fillIds }));
  }

  async positions(ref: WalletRef, scope: VenueScope): Promise<VenuePositionRecord[]> {
    const rows = await withTenant(this.#db, ref, (tx) =>
      tx
        .select()
        .from(positions)
        .where(
          and(
            eq(positions.walletId, ref.walletId),
            eq(positions.venue, scope.venue),
            eq(positions.network, scope.network),
          ),
        ),
    );
    return rows.map(positionOf);
  }

  async saveReconciliation(ref: WalletRef, scope: VenueScope, write: ReconcileWrite): Promise<void> {
    const base = { tenantId: ref.tenantId, walletId: ref.walletId, venue: scope.venue, network: scope.network };
    await withTenant(this.#db, ref, async (tx) => {
      const fresh = await insertFills(tx, ref, scope, write.fills);
      await updateOrders(tx, ref, write.orders);
      await tx
        .delete(positions)
        .where(
          and(
            eq(positions.walletId, ref.walletId),
            eq(positions.venue, scope.venue),
            eq(positions.network, scope.network),
          ),
        );
      if (write.positions.length > 0) {
        await tx.insert(positions).values(
          write.positions.map((p) => ({
            ...base,
            market: p.market,
            size: p.size,
            entryPrice: p.entryPrice,
            liquidationPrice: p.liquidationPrice,
            leverage: p.leverage,
          })),
        );
      }
      if (write.funding.length > 0) {
        await tx
          .insert(funding)
          .values(
            write.funding.map((f) => ({
              ...base,
              market: f.market,
              at: f.at,
              amount: f.amount,
              rate: f.rate,
              size: f.size,
            })),
          )
          .onConflictDoNothing();
      }
      await insertEvents(tx, ref, scope, write.events);
      await tellTrades(tx, ref, scope, { fills: fresh, orders: write.orders, positions: write.positions });
      await tellEnded(tx, ref, write.orders);
    });
  }

  async recordEvents(ref: WalletRef, scope: VenueScope, list: readonly TradeEvent[]): Promise<void> {
    if (list.length === 0) return;
    await withTenant(this.#db, ref, (tx) => insertEvents(tx, ref, scope, list));
  }

  async foreignActivity(ref: WalletRef, scope: VenueScope, activity: ForeignActivity): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      const added = await insertEvents(tx, ref, scope, activity.events);
      if (added === 0) return;
      const { orders: placed, trades } = activity;
      await recordAudit(tx, ref, {
        action: 'agents.wallet.foreign-trading',
        target: ref.walletId,
        data: { ...scope, orders: placed, trades, paused: await pauseWallet(tx, ref) },
      });
      await raiseAlert(
        tx,
        {
          kind: 'agents.trading.foreign',
          data: { wallet: await walletName(tx, ref), venue: activity.venueName, orders: placed, trades },
        },
        { dedupKey: `foreign-trading:${ref.walletId}:${scope.venue}`, cooldownSeconds: FOREIGN_ALERT_COOLDOWN_S },
      );
    });
  }

  async unansweredOrder(ref: WalletRef, scope: VenueScope, unanswered: UnansweredOrder): Promise<void> {
    const { order, symbol, venueName } = unanswered;
    const { market, side, size } = order.intent;
    const event: TradeEvent = {
      kind: 'order-unanswered',
      orderId: order.id,
      details: { market, side, size, sendBy: order.sendBy?.toISOString() ?? null },
      once: order.id,
    };
    await withTenant(this.#db, ref, async (tx) => {
      const added = await insertEvents(tx, ref, scope, [event]);
      if (added === 0) return;
      await recordAudit(tx, ref, {
        action: 'agents.wallet.unanswered-order',
        target: ref.walletId,
        data: { ...scope, orderId: order.id, market, side, size, paused: await pauseWallet(tx, ref) },
      });
      await raiseAlert(
        tx,
        {
          kind: 'agents.trading.unanswered',
          data: { wallet: await walletName(tx, ref), venue: venueName, market: symbol, side, size },
        },
        { dedupKey: `unanswered-order:${order.id}`, cooldownSeconds: FOREIGN_ALERT_COOLDOWN_S },
      );
    });
  }

  async keyRenewed(ref: WalletRef, scope: VenueScope, { address }: { readonly address: string }): Promise<void> {
    await withTenant(this.#db, ref, (tx) =>
      recordAudit(tx, ref, {
        action: 'agents.venue.trading-key-renewed',
        target: ref.walletId,
        data: { ...scope, agentAddress: address },
      }),
    );
  }

  async keyNotRenewed(ref: WalletRef, scope: VenueScope, notice: KeyNotice): Promise<void> {
    const { venueName, validUntil, reason } = notice;
    await withTenant(this.#db, ref, async (tx) => {
      const data = {
        wallet: await walletName(tx, ref),
        venue: venueName,
        validUntil: validUntil.toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'UTC' }),
        reason,
      };
      await raiseAlert(
        tx,
        { kind: 'agents.trading.key', data },
        { dedupKey: `trading-key:${ref.walletId}:${scope.venue}`, cooldownSeconds: KEY_ALERT_COOLDOWN_S },
      );
    });
  }

  async openFlatten(ref: WalletRef, scope: VenueScope): Promise<FlattenRequest | undefined> {
    const [row] = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({
          id: flattens.id,
          requestedAt: flattens.requestedAt,
          closes: flattens.closes,
          positions: flattens.positions,
        })
        .from(flattens)
        .where(
          and(
            eq(flattens.walletId, ref.walletId),
            eq(flattens.venue, scope.venue),
            eq(flattens.network, scope.network),
            eq(flattens.status, 'open'),
          ),
        )
        .limit(1),
    );
    return row;
  }

  async saveFlattenProgress(
    ref: WalletRef,
    id: string,
    progress: Pick<FlattenRequest, 'closes' | 'positions'>,
  ): Promise<void> {
    await withTenant(this.#db, ref, (tx) =>
      tx
        .update(flattens)
        .set({ closes: progress.closes, positions: progress.positions })
        .where(and(eq(flattens.id, id), eq(flattens.walletId, ref.walletId))),
    );
  }

  async finishFlatten(ref: WalletRef, id: string, end: FlattenEnd): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      const [ended] = await tx
        .update(flattens)
        .set({
          status: end.status,
          reason: end.reason,
          closes: end.closes,
          positions: end.positions,
          finishedAt: new Date(),
        })
        .where(and(eq(flattens.id, id), eq(flattens.walletId, ref.walletId), eq(flattens.status, 'open')))
        .returning({ id: flattens.id });
      // Nothing was open, or nothing to tell: a flatten of an empty account is not news.
      if (!ended || (end.status === 'done' && end.positions === 0)) return;
      await raiseAlert(
        tx,
        {
          kind: 'agents.trading.flatten',
          data: {
            wallet: await walletName(tx, ref),
            venue: end.venueName,
            outcome: end.status,
            closed: end.status === 'done' ? end.positions : 0,
            reason: end.reason,
          },
        },
        { dedupKey: `flatten:${id}`, cooldownSeconds: 3600 },
      );
    });
  }

  async guardView(ref: WalletRef, scope: VenueScope): Promise<GuardView> {
    return withTenant(this.#db, ref, async (tx) => {
      const [guard] = await tx.select().from(guards).where(eq(guards.walletId, ref.walletId));
      const [open] = await tx
        .select({ id: flattens.id })
        .from(flattens)
        .where(
          and(
            eq(flattens.walletId, ref.walletId),
            eq(flattens.venue, scope.venue),
            eq(flattens.network, scope.network),
            eq(flattens.status, 'open'),
          ),
        )
        .limit(1);
      const held = await tx
        .select()
        .from(positions)
        .where(
          and(
            eq(positions.walletId, ref.walletId),
            eq(positions.venue, scope.venue),
            eq(positions.network, scope.network),
          ),
        );
      const reductions = await tx
        .select({
          market: orders.market,
          last: max(orders.createdAt),
          live: sql<number>`count(*) FILTER (WHERE ${inArray(orders.status, [...LIVE])})`.mapWith(Number),
        })
        .from(orders)
        .where(and(inScope(ref, scope), eq(orders.origin, 'guard')))
        .groupBy(orders.market);
      return {
        guard: guardOf(guard),
        flattening: open !== undefined,
        positions: held.map(positionOf),
        lastReduceAt: new Map(reductions.flatMap((r) => (r.last ? [[r.market as AssetId, r.last] as const] : []))),
        reducing: new Set(reductions.filter((r) => r.live > 0).map((r) => r.market as AssetId)),
      };
    });
  }

  async liquidationNear(ref: WalletRef, notice: LiquidationNotice): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      await raiseAlert(
        tx,
        { kind: 'agents.trading.liquidation', data: { ...notice, wallet: await walletName(tx, ref) } },
        {
          dedupKey: `liquidation-near:${ref.walletId}:${notice.venue}:${notice.market}`,
          cooldownSeconds: NEAR_ALERT_COOLDOWN_S,
        },
      );
    });
  }

  async guardReduce(ref: WalletRef, scope: VenueScope, order: EngineOrder, notice: LiquidationNotice): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      await insertEngineOrders(tx, ref, scope, [order]);
      await recordAudit(tx, ref, {
        action: 'agents.trading.guard',
        target: ref.walletId,
        data: {
          orderId: order.order.id,
          market: order.order.intent.market,
          side: order.order.intent.side,
          size: order.order.intent.size,
          distance: notice.distance,
        },
      });
      await raiseAlert(
        tx,
        { kind: 'agents.trading.liquidation', data: { ...notice, wallet: await walletName(tx, ref) } },
        { dedupKey: `liquidation-reduce:${order.order.id}`, cooldownSeconds: REDUCE_ALERT_COOLDOWN_S },
      );
    });
  }

  async missedStop(ref: WalletRef, scope: VenueScope, order: EngineOrder, notice: MissedStopNotice): Promise<void> {
    const { stopId, ...told } = notice;
    await withTenant(this.#db, ref, async (tx) => {
      await insertEngineOrders(tx, ref, scope, [order]);
      const { id, intent } = order.order;
      await recordAudit(tx, ref, {
        action: 'agents.trading.stop-missed',
        target: ref.walletId,
        data: { orderId: id, stopId, market: intent.market, side: intent.side, size: intent.size },
      });
      await raiseAlert(
        tx,
        { kind: 'agents.trading.stop-missed', data: { ...told, wallet: await walletName(tx, ref) } },
        { dedupKey: `stop-missed:${stopId}:${String(told.again)}`, cooldownSeconds: MISSED_STOP_COOLDOWN_S },
      );
    });
  }
}
