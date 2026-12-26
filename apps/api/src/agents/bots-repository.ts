import type { BotAlert, OrderMandate, WalletAddresses } from '@defigents/core';
import {
  databaseError,
  raiseAlert,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
  type Transaction,
} from '@defigents/db';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { BotExistsError } from '../errors.ts';
import { NOT_STOPPED } from './live-bot-rules.ts';
import { insertMandate, type OrderRow } from './trading-repository.ts';

const { bots, botState, botTrades, botEquity, botEvents, managedWallets, tradeMandates, tradeOrders, tradePositions } =
  schema;

/**
 * Bots as the API reads and writes them (Agents 4-6, 4-7): the user starts one, pauses, resumes and
 * stops it, renews a live bot's mandate; the engine runs it and fills its state, trades, curve and
 * events. A live bot's mandate is written and revoked with it, in the same transaction.
 */

const UNIQUE_VIOLATION = '23505';

export type BotTradeRow = typeof botTrades.$inferSelect;
const RECENT_BOTS = 50;
/** Paper bots a wallet runs at once: enough to compare strategies and markets, few enough for the engine. */
export const MAX_PAPER_BOTS = 20;

export type MandateRow = typeof tradeMandates.$inferSelect;

/** The venue's position on a live bot's market, as the engine last read it. */
export interface VenuePositionRow {
  readonly size: string;
  readonly entryPrice: string | null;
  readonly leverage: number | null;
  readonly updatedAt: Date;
}

interface BotBaseRow {
  readonly id: string;
  readonly walletId: string;
  readonly walletName: string;
  readonly strategy: string;
  readonly version: number;
  readonly market: string;
  readonly params: unknown;
  readonly mode: string;
  readonly status: string;
  readonly reason: string | null;
  readonly createdAt: Date;
  readonly stoppedAt: Date | null;
  readonly state: unknown;
  readonly equity: string | null;
  /** Its equity when the day (UTC) began; null when it had no point yet. */
  readonly dayStart: string | null;
  readonly trades: number;
  readonly closeOnStop: boolean;
}

export interface BotRow extends BotBaseRow {
  /** A live bot's mandate in force (its newest not revoked). */
  readonly mandate: MandateRow | null;
  /** A live bot's position on the venue. */
  readonly venuePosition: VenuePositionRow | null;
  /** The orders of a live bot open on the venue that close its position. */
  readonly exits: readonly OrderRow[];
}

export interface BotWalletRow extends WalletAddresses {
  readonly id: string;
  readonly name: string;
  /** Bots not stopped yet, by mode. */
  readonly paper: number;
  readonly live: number;
}

export interface NewBot {
  readonly walletId: string;
  readonly strategy: string;
  readonly version: number;
  readonly market: string;
  readonly params: unknown;
  readonly mode: 'paper' | 'live';
  /** The first line of its log, in words. */
  readonly started: string;
  /** A live bot's mandate, written with it. */
  readonly mandate: BotMandateWrite | null;
  readonly alert: BotAlert | null;
}

export interface BotMandateWrite {
  readonly mandate: OrderMandate;
  readonly network: string;
}

/** A change of a bot by the user: the line of its log, the audit, the alert. */
export interface BotChange {
  readonly message: string;
  readonly audit: AuditEvent;
  readonly alert: BotAlert | null;
}

const lastEquity = sql<string | null>`(
  select ${botEquity.equity} from ${botEquity}
  where ${botEquity.botId} = ${bots.id} order by ${botEquity.at} desc limit 1)`;
const dayStartEquity = sql<string | null>`(
  select ${botEquity.equity} from ${botEquity}
  where ${botEquity.botId} = ${bots.id} and ${botEquity.at} <= date_trunc('day', now(), 'UTC')
  order by ${botEquity.at} desc limit 1)`;
const tradeCount = sql<number>`(select count(*)::int from ${botTrades} where ${botTrades.botId} = ${bots.id})`;
/** User actions are each told once; the engine's own alerts have their keys. */
const USER_ALERT_COOLDOWN_S = 60;

async function tell(tx: Transaction, botId: string, alert: BotAlert | null): Promise<void> {
  if (alert === null) return;
  const dedupKey = `bot-${alert.data.stage}:${botId}:${String(Date.now())}`;
  await raiseAlert(tx, alert, { dedupKey, cooldownSeconds: USER_ALERT_COOLDOWN_S });
}

function activeBots(mode: 'paper' | 'live') {
  return sql<number>`(count(${bots.id}) filter (where ${bots.mode} = ${mode}))::int`;
}

/** Two starts at the same instant may pass the cap by one: it only bounds the engine's work. */
async function refusePaperPastCap(tx: Transaction, walletId: string): Promise<void> {
  const [row] = await tx
    .select({ running: count() })
    .from(bots)
    .where(and(eq(bots.walletId, walletId), eq(bots.mode, 'paper'), NOT_STOPPED));
  if ((row?.running ?? 0) >= MAX_PAPER_BOTS) {
    throw new BotExistsError(`This wallet already runs ${String(MAX_PAPER_BOTS)} paper bots: stop one first`);
  }
}

async function revokeMandates(tx: Transaction, botId: string, now: Date): Promise<void> {
  await tx
    .update(tradeMandates)
    .set({ revokedAt: now })
    .where(and(eq(tradeMandates.botId, botId), isNull(tradeMandates.revokedAt)));
}

function selectBots(tx: Transaction) {
  return tx
    .select({
      id: bots.id,
      walletId: bots.walletId,
      walletName: managedWallets.name,
      strategy: bots.strategy,
      version: bots.version,
      market: bots.market,
      params: bots.params,
      mode: bots.mode,
      status: bots.status,
      reason: bots.reason,
      createdAt: bots.createdAt,
      stoppedAt: bots.stoppedAt,
      state: botState.state,
      equity: lastEquity,
      dayStart: dayStartEquity,
      trades: tradeCount,
      closeOnStop: bots.closeOnStop,
    })
    .from(bots)
    .innerJoin(managedWallets, eq(managedWallets.id, bots.walletId))
    .leftJoin(botState, eq(botState.botId, bots.id));
}

const NO_LIVE_FACTS = { mandate: null, venuePosition: null, exits: [] } as const;

/** A live bot's mandate in force, its position on the venue and what closes it, read for the bots shown. */
async function withLiveFacts(tx: Transaction, rows: readonly BotBaseRow[]): Promise<BotRow[]> {
  const live = rows.filter((r) => r.mode === 'live');
  if (live.length === 0) return rows.map((r) => ({ ...r, ...NO_LIVE_FACTS }));
  const mandates = await tx
    .select()
    .from(tradeMandates)
    .where(
      and(
        inArray(
          tradeMandates.botId,
          live.map((r) => r.id),
        ),
        isNull(tradeMandates.revokedAt),
      ),
    )
    .orderBy(desc(tradeMandates.createdAt));
  const positions = await tx
    .select()
    .from(tradePositions)
    .where(
      inArray(
        tradePositions.walletId,
        live.map((r) => r.walletId),
      ),
    );
  const exits = await tx
    .select()
    .from(tradeOrders)
    .where(
      and(
        inArray(
          tradeOrders.walletId,
          live.map((r) => r.walletId),
        ),
        inArray(tradeOrders.status, ['open', 'partially_filled']),
        eq(tradeOrders.reduceOnly, true),
        isNotNull(tradeOrders.botId),
      ),
    );
  return rows.map((r) => {
    if (r.mode !== 'live') return { ...r, ...NO_LIVE_FACTS };
    const held = positions.find((p) => p.walletId === r.walletId && p.market === r.market);
    return {
      ...r,
      mandate: mandates.find((m) => m.botId === r.id) ?? null,
      venuePosition: held ?? null,
      exits: exits.filter((o) => o.botId === r.id),
    };
  });
}

export class BotsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The workspace's newest bots, the running ones first. */
  list(ctx: TenantContext): Promise<BotRow[]> {
    return withTenant(this.#db, ctx, async (tx) =>
      withLiveFacts(
        tx,
        await selectBots(tx)
          .orderBy(sql`${bots.status} = 'stopped'`, desc(bots.createdAt))
          .limit(RECENT_BOTS),
      ),
    );
  }

  async one(ctx: TenantContext, botId: string): Promise<BotRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, async (tx) =>
      withLiveFacts(tx, await selectBots(tx).where(eq(bots.id, botId))),
    );
    return row;
  }

  /** The managed wallets that can trade, and how many bots run on each. */
  wallets(ctx: TenantContext): Promise<BotWalletRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      return tx
        .select({
          id: managedWallets.id,
          name: managedWallets.name,
          evmAddress: managedWallets.evmAddress,
          solanaAddress: managedWallets.solanaAddress,
          paper: activeBots('paper'),
          live: activeBots('live'),
        })
        .from(managedWallets)
        .leftJoin(bots, and(eq(bots.walletId, managedWallets.id), NOT_STOPPED))
        .where(
          and(
            eq(managedWallets.state, 'active'),
            or(isNotNull(managedWallets.evmAddress), isNotNull(managedWallets.solanaAddress)),
          ),
        )
        .groupBy(managedWallets.id, managedWallets.name, managedWallets.evmAddress, managedWallets.solanaAddress)
        .orderBy(asc(managedWallets.name));
    });
  }

  /**
   * Writes the bot with the first line of its log, a live one with its mandate and its alert; a
   * wallet that already runs a live one refuses another, and paper ones past the cap.
   */
  async create(ctx: TenantContext, bot: NewBot): Promise<string> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
        if (bot.mode === 'paper') await refusePaperPastCap(tx, bot.walletId);
        const [row] = await tx
          .insert(bots)
          .values({
            tenantId: ctx.tenantId,
            walletId: bot.walletId,
            strategy: bot.strategy,
            version: bot.version,
            market: bot.market,
            params: bot.params,
            mode: bot.mode,
            createdBy: ctx.userId ?? null,
          })
          .returning({ id: bots.id });
        if (row === undefined) throw new Error('bot not inserted');
        if (bot.mandate !== null) {
          await insertMandate(tx, ctx, { walletId: bot.walletId, ...bot.mandate, botId: row.id });
        }
        await tx
          .insert(botEvents)
          .values({ tenantId: ctx.tenantId, botId: row.id, kind: 'started', message: bot.started });
        await recordAudit(tx, ctx, {
          action: 'agents.bot-started',
          target: row.id,
          data: {
            walletId: bot.walletId,
            strategy: bot.strategy,
            version: bot.version,
            market: bot.market,
            mode: bot.mode,
            mandateId: bot.mandate?.mandate.id ?? null,
          },
        });
        await tell(tx, row.id, bot.alert);
        return row.id;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new BotExistsError();
      throw error;
    }
  }

  /**
   * Stops a bot that is not stopped yet, with the kill switch's choice for its position, and revokes
   * its mandate; false when there was nothing to stop.
   */
  stop(ctx: TenantContext, botId: string, closeOnStop: boolean, change: BotChange): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const now = new Date();
      const stopped = await tx
        .update(bots)
        .set({ status: 'stopped', reason: change.message, closeOnStop, stoppedAt: now, updatedAt: now })
        .where(and(eq(bots.id, botId), NOT_STOPPED))
        .returning({ id: bots.id });
      if (stopped.length === 0) return false;
      await revokeMandates(tx, botId, now);
      await this.#changed(tx, ctx, botId, 'stopped', change, now);
      return true;
    });
  }

  /** Pauses a running bot; false when it was not running. */
  pause(ctx: TenantContext, botId: string, change: BotChange): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const now = new Date();
      const paused = await tx
        .update(bots)
        .set({ status: 'paused', reason: change.message, updatedAt: now })
        .where(and(eq(bots.id, botId), eq(bots.status, 'running')))
        .returning({ id: bots.id });
      if (paused.length === 0) return false;
      await this.#changed(tx, ctx, botId, 'paused', change, now);
      return true;
    });
  }

  /** Resumes a paused bot, a live one with its new mandate; false when it was not paused. */
  resume(ctx: TenantContext, botId: string, mandate: BotMandateWrite | null, change: BotChange): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const now = new Date();
      const resumed = await tx
        .update(bots)
        .set({ status: 'running', reason: null, updatedAt: now })
        .where(and(eq(bots.id, botId), eq(bots.status, 'paused')))
        .returning({ id: bots.id, walletId: bots.walletId });
      const [row] = resumed;
      if (row === undefined) return false;
      if (mandate !== null) await this.#renew(tx, ctx, { botId, walletId: row.walletId, ...mandate }, now);
      await this.#changed(tx, ctx, botId, 'resumed', change, now);
      return true;
    });
  }

  /** A new mandate for a live bot that is not stopped, the old one revoked; false when it is stopped. */
  renew(ctx: TenantContext, botId: string, mandate: BotMandateWrite, change: BotChange): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .select({ walletId: bots.walletId })
        .from(bots)
        .where(and(eq(bots.id, botId), eq(bots.mode, 'live'), NOT_STOPPED))
        .for('update');
      if (row === undefined) return false;
      const now = new Date();
      await this.#renew(tx, ctx, { botId, walletId: row.walletId, ...mandate }, now);
      await this.#changed(tx, ctx, botId, 'renewed', change, now);
      return true;
    });
  }

  async #renew(
    tx: Transaction,
    ctx: TenantContext,
    write: BotMandateWrite & { botId: string; walletId: string },
    now: Date,
  ): Promise<void> {
    await revokeMandates(tx, write.botId, now);
    await insertMandate(tx, ctx, write);
  }

  async #changed(
    tx: Transaction,
    ctx: TenantContext,
    botId: string,
    kind: 'stopped' | 'paused' | 'resumed' | 'renewed',
    change: BotChange,
    now: Date,
  ): Promise<void> {
    await tx.insert(botEvents).values({ tenantId: ctx.tenantId, botId, kind, message: change.message, at: now });
    await recordAudit(tx, ctx, change.audit);
    await tell(tx, botId, change.alert);
  }

  curve(ctx: TenantContext, botId: string): Promise<{ at: Date; equity: string }[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ at: botEquity.at, equity: botEquity.equity })
        .from(botEquity)
        .where(eq(botEquity.botId, botId))
        .orderBy(asc(botEquity.at)),
    );
  }

  trades(ctx: TenantContext, botId: string, limit: number): Promise<BotTradeRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx.select().from(botTrades).where(eq(botTrades.botId, botId)).orderBy(desc(botTrades.closedAt)).limit(limit),
    );
  }

  /** The orders a live bot sent, the newest first. */
  orders(ctx: TenantContext, botId: string, limit: number): Promise<OrderRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(tradeOrders)
        .where(
          and(
            // Its wallet narrows the read to an index: orders have none on the bot alone.
            inArray(tradeOrders.walletId, tx.select({ id: bots.walletId }).from(bots).where(eq(bots.id, botId))),
            eq(tradeOrders.botId, botId),
          ),
        )
        .orderBy(desc(tradeOrders.createdAt))
        .limit(limit),
    );
  }

  events(ctx: TenantContext, botId: string, limit: number): Promise<{ kind: string; message: string; at: Date }[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ kind: botEvents.kind, message: botEvents.message, at: botEvents.at })
        .from(botEvents)
        .where(eq(botEvents.botId, botId))
        .orderBy(desc(botEvents.at))
        .limit(limit),
    );
  }
}
