import { decimal, sumDecimals, type AssetId, type ChainId, type OrderMandate, type OrderSide } from '@defigents/core';
import { raiseAlert, schema, withTenant, type Database, type Transaction } from '@defigents/db';
import { mandateNotional, type MandateUse } from '@defigents/strategies';
import { and, desc, eq, isNotNull, isNull, like, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { orderTypeSchema } from '../order-type.ts';
import type { VenueScope, WalletRef } from '../store.ts';
import { fillSources, marketHistory } from '../trade-history.ts';
import { walletName } from '../wallet-name.ts';
import type {
  BotAlertAsk,
  BotMode,
  BotNotice,
  BotStatus,
  BotStore,
  BotWrite,
  LiveData,
  LiveDataRequest,
  PaperNotice,
  StoredBot,
} from './bot-store.ts';

const { bots, botState, botTrades, botEquity, botEvents, strategyVersions, tradeOrders, tradeMandates } = schema;

const MODES: ReadonlySet<string> = new Set<BotMode>(['paper', 'live']);
const STATUSES: ReadonlySet<string> = new Set<BotStatus>(['running', 'paused', 'stopped']);

/**
 * A stopped paper bot whose books still hold a position: the engine closes it at the market and
 * saves the books, after which the bot is no longer read. A stop older than a day is left alone.
 */
const STOPPED_WITH_POSITION = sql`(${bots.status} = 'stopped'
  AND ${bots.mode} = 'paper'
  AND ${bots.stoppedAt} > now() - interval '1 day'
  AND coalesce(${botState.state} #> '{book,ledger,position}', 'null'::jsonb) <> 'null'::jsonb)`;

/**
 * A stopped live bot the engine has not finished stopping (its entries to cancel, and with the kill
 * switch's "close" its position to close). A stop older than a day is left alone.
 */
const STOPPING_LIVE = sql`(${bots.status} = 'stopped'
  AND ${bots.mode} = 'live'
  AND ${bots.stoppedAt} > now() - interval '1 day'
  AND coalesce(${botState.state} ->> 'finished', 'false') <> 'true')`;

/** A bot not stopped whose strategy's version was retired, without the line that says so in its log. */
const RETIRED_UNTOLD = sql<boolean>`(${bots.status} <> 'stopped'
  AND EXISTS (SELECT 1 FROM ${strategyVersions}
               WHERE ${strategyVersions.strategy} = ${bots.strategy} AND ${strategyVersions.version} = ${bots.version}
                 AND ${strategyVersions.stage} = 'retired')
  AND NOT EXISTS (SELECT 1 FROM ${botEvents} WHERE ${botEvents.botId} = ${bots.id} AND ${botEvents.kind} = 'retired'))`;

const mandateMarkets = z.array(
  z.object({
    asset: z.string(),
    venueRef: z.string(),
    maxBuyPrice: z.string().nullable(),
    minSellPrice: z.string().nullable(),
  }),
);

function mandateOf(row: typeof tradeMandates.$inferSelect): OrderMandate {
  const markets = mandateMarkets.parse(row.markets).map((m) => ({
    asset: m.asset as AssetId,
    venueRef: m.venueRef,
    maxBuyPrice: m.maxBuyPrice === null ? null : decimal(m.maxBuyPrice),
    minSellPrice: m.minSellPrice === null ? null : decimal(m.minSellPrice),
  }));
  return {
    kind: 'orders',
    id: row.id,
    venue: row.venue as ChainId,
    markets,
    sides: (row.sides ?? []).filter((s): s is OrderSide => s === 'buy' || s === 'sell'),
    maxOrderNotional: decimal(row.maxOrderNotional ?? '0'),
    maxTotalNotional: decimal(row.maxTotalNotional ?? '0'),
    maxLeverage: row.maxLeverage ?? 1,
    crossMargin: row.crossMargin,
    reduceOnly: row.reduceOnly,
    expiresAt: row.expiresAt,
  };
}

async function tell(tx: Transaction, ref: WalletRef, ask: BotAlertAsk): Promise<void> {
  const { notice, once } = ask;
  const wallet = await walletName(tx, ref);
  await raiseAlert(
    tx,
    'venue' in notice
      ? { kind: 'paper.bot', data: { ...notice, wallet } }
      : { kind: 'agents.bot', data: { ...notice, wallet } },
    once,
  );
}

/** Stops, pauses and errors of the engine: told once a day per bot and stage. */
function onceOf(botId: string, notice: BotNotice | PaperNotice) {
  return { dedupKey: `bot-${notice.stage}:${botId}`, cooldownSeconds: 86_400 };
}

function modeOf(text: string): BotMode {
  if (!MODES.has(text)) throw new Error(`unknown bot mode in the database: ${text}`);
  return text as BotMode;
}

function statusOf(text: string): BotStatus {
  if (!STATUSES.has(text)) throw new Error(`unknown bot status in the database: ${text}`);
  return text as BotStatus;
}

/** The engine's bots in PostgreSQL, through the app role inside the wallet's workspace. */
export class PostgresBotStore implements BotStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async bots(ref: WalletRef, venue: ChainId): Promise<StoredBot[]> {
    const rows = await withTenant(this.#db, ref, (tx) =>
      tx
        .select({
          id: bots.id,
          strategy: bots.strategy,
          version: bots.version,
          market: bots.market,
          params: bots.params,
          mode: bots.mode,
          status: bots.status,
          closeOnStop: bots.closeOnStop,
          state: botState.state,
          createdAt: bots.createdAt,
          retiredUntold: RETIRED_UNTOLD,
        })
        .from(bots)
        .leftJoin(botState, eq(botState.botId, bots.id))
        .where(
          and(
            eq(bots.walletId, ref.walletId),
            like(bots.market, `${venue}/%`),
            or(ne(bots.status, 'stopped'), STOPPED_WITH_POSITION, STOPPING_LIVE),
          ),
        ),
    );
    return rows.map((r) => ({ ...r, mode: modeOf(r.mode), status: statusOf(r.status), state: r.state ?? null }));
  }

  async save(ref: WalletRef, botId: string, write: BotWrite): Promise<void> {
    const { tenantId } = ref;
    await withTenant(this.#db, ref, async (tx) => {
      const now = new Date();
      await tx
        .insert(botState)
        .values({ botId, tenantId, state: write.state, updatedAt: now })
        .onConflictDoUpdate({ target: botState.botId, set: { state: write.state, updatedAt: now } });
      if (write.trades.length > 0) {
        await tx.insert(botTrades).values(
          write.trades.map((t) => ({
            tenantId,
            botId,
            side: t.side,
            openedAt: new Date(t.openedAt),
            closedAt: new Date(t.closedAt),
            size: t.size,
            entryPrice: t.entryPrice,
            exitPrice: t.exitPrice,
            gross: t.gross,
            fees: t.fees,
            funding: t.funding,
            net: t.net,
            reason: t.reason,
            phase: t.phase,
          })),
        );
      }
      if (write.events.length > 0) {
        await tx.insert(botEvents).values(
          write.events.map((e) => ({
            tenantId,
            botId,
            kind: e.kind,
            message: e.message,
            details: e.details,
            at: e.at,
          })),
        );
      }
      if (write.equity !== null) {
        const { at, equity } = write.equity;
        await tx
          .insert(botEquity)
          .values({ tenantId, botId, at, equity })
          .onConflictDoUpdate({ target: [botEquity.botId, botEquity.at], set: { equity } });
      }
      for (const ask of write.news) await tell(tx, ref, ask);
    });
  }

  async stop(ref: WalletRef, botId: string, reason: string, alert: BotNotice | PaperNotice | null): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      const now = new Date();
      const stopped = await tx
        .update(bots)
        .set({ status: 'stopped', reason, stoppedAt: now, updatedAt: now })
        .where(and(eq(bots.id, botId), ne(bots.status, 'stopped')))
        .returning({ id: bots.id });
      if (stopped.length === 0) return;
      await tx.insert(botEvents).values({ tenantId: ref.tenantId, botId, kind: 'stopped', message: reason, at: now });
      await tx
        .update(tradeMandates)
        .set({ revokedAt: now })
        .where(and(eq(tradeMandates.botId, botId), isNull(tradeMandates.revokedAt)));
      if (alert !== null) await tell(tx, ref, { notice: alert, once: onceOf(botId, alert) });
    });
  }

  async pause(ref: WalletRef, botId: string, reason: string, alert: BotNotice | null): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      const now = new Date();
      const paused = await tx
        .update(bots)
        .set({ status: 'paused', reason, updatedAt: now })
        .where(and(eq(bots.id, botId), eq(bots.status, 'running')))
        .returning({ id: bots.id });
      if (paused.length === 0) return;
      await tx.insert(botEvents).values({ tenantId: ref.tenantId, botId, kind: 'paused', message: reason, at: now });
      if (alert !== null) await tell(tx, ref, { notice: alert, once: onceOf(botId, alert) });
    });
  }

  async retired(ref: WalletRef, botId: string, message: string, alert: BotNotice | PaperNotice): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      await tx.insert(botEvents).values({ tenantId: ref.tenantId, botId, kind: 'retired', message });
      await tell(tx, ref, { notice: alert, once: onceOf(botId, alert) });
    });
  }

  async alert(ref: WalletRef, ask: BotAlertAsk): Promise<void> {
    await withTenant(this.#db, ref, (tx) => tell(tx, ref, ask));
  }

  async liveData(ref: WalletRef, scope: VenueScope, request: LiveDataRequest): Promise<LiveData> {
    return withTenant(this.#db, ref, async (tx) => {
      const { fills, funding } = await marketHistory(tx, ref, scope, request.market, request.since);
      const ids = [...new Set(fills.flatMap((f) => (f.orderId === undefined ? [] : [f.orderId])))];
      return {
        fills,
        funding,
        orders: await fillSources(tx, ids),
        mandate: await mandateUse(tx, request.botId),
      };
    });
  }
}

/**
 * The bot's mandate in force (its newest not revoked), with what its opening orders that left are
 * worth: what the signer counts against its total (it may count a little less, never more).
 */
async function mandateUse(tx: Transaction, botId: string): Promise<MandateUse | null> {
  const [row] = await tx
    .select()
    .from(tradeMandates)
    .where(and(eq(tradeMandates.botId, botId), isNull(tradeMandates.revokedAt)))
    .orderBy(desc(tradeMandates.createdAt))
    .limit(1);
  if (row === undefined) return null;
  const sent = await tx
    .select({ market: tradeOrders.market, side: tradeOrders.side, size: tradeOrders.size, type: tradeOrders.orderType })
    .from(tradeOrders)
    .where(
      and(eq(tradeOrders.mandateId, row.id), eq(tradeOrders.reduceOnly, false), isNotNull(tradeOrders.submittedAt)),
    );
  const used = sumDecimals(
    sent.map((o) =>
      mandateNotional({
        venue: row.venue as ChainId,
        market: o.market as AssetId,
        side: o.side === 'sell' ? 'sell' : 'buy',
        size: decimal(o.size),
        type: orderTypeSchema.parse(o.type),
        reduceOnly: false,
        bot: botId,
      }),
    ),
  );
  return { mandate: mandateOf(row), used };
}
