import {
  databaseError,
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantContext,
  type Transaction,
} from '@defigents/db';
import { and, asc, count, desc, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { BotExistsError } from '../errors.ts';

const { bots, botState, botTrades, botEquity, botEvents, managedWallets } = schema;

/**
 * Bots as the API reads and writes them (Agents 4-6): the user starts one (paper in this block) and
 * stops it; the engine runs it and fills its state, trades, curve and events.
 */

const UNIQUE_VIOLATION = '23505';

export type BotTradeRow = typeof botTrades.$inferSelect;
const RECENT_BOTS = 50;

export interface BotRow {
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
  readonly trades: number;
}

export interface BotWalletRow {
  readonly id: string;
  readonly name: string;
  readonly busy: boolean;
}

export interface NewBot {
  readonly walletId: string;
  readonly strategy: string;
  readonly version: number;
  readonly market: string;
  readonly params: unknown;
  readonly mode: 'paper';
  /** The first line of its log, in words. */
  readonly started: string;
}

const lastEquity = sql<string | null>`(
  select ${botEquity.equity} from ${botEquity}
  where ${botEquity.botId} = ${bots.id} order by ${botEquity.at} desc limit 1)`;
const tradeCount = sql<number>`(select count(*)::int from ${botTrades} where ${botTrades.botId} = ${bots.id})`;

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
      trades: tradeCount,
    })
    .from(bots)
    .innerJoin(managedWallets, eq(managedWallets.id, bots.walletId))
    .leftJoin(botState, eq(botState.botId, bots.id));
}

export class BotsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The workspace's newest bots, the running ones first. */
  list(ctx: TenantContext): Promise<BotRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      selectBots(tx)
        .orderBy(sql`${bots.status} = 'stopped'`, desc(bots.createdAt))
        .limit(RECENT_BOTS),
    );
  }

  async one(ctx: TenantContext, botId: string): Promise<BotRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, (tx) => selectBots(tx).where(eq(bots.id, botId)));
    return row;
  }

  /** The managed wallets that can trade, and whether a bot runs on each. */
  wallets(ctx: TenantContext): Promise<BotWalletRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const rows = await tx
        .select({ id: managedWallets.id, name: managedWallets.name, bots: count(bots.id) })
        .from(managedWallets)
        .leftJoin(bots, and(eq(bots.walletId, managedWallets.id), ne(bots.status, 'stopped')))
        .where(and(eq(managedWallets.state, 'active'), isNotNull(managedWallets.evmAddress)))
        .groupBy(managedWallets.id, managedWallets.name)
        .orderBy(asc(managedWallets.name));
      return rows.map((r) => ({ id: r.id, name: r.name, busy: r.bots > 0 }));
    });
  }

  /** Writes the bot with the first line of its log; a wallet that already runs one refuses. */
  async create(ctx: TenantContext, bot: NewBot): Promise<string> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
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
        await tx
          .insert(botEvents)
          .values({ tenantId: ctx.tenantId, botId: row.id, kind: 'started', message: bot.started });
        await recordAudit(tx, ctx, {
          action: 'agents.bot-started',
          target: row.id,
          data: { walletId: bot.walletId, strategy: bot.strategy, version: bot.version, mode: bot.mode },
        });
        return row.id;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new BotExistsError();
      throw error;
    }
  }

  /** Stops a bot that is not stopped yet; false when there was nothing to stop. */
  stop(ctx: TenantContext, botId: string, reason: string): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const now = new Date();
      const stopped = await tx
        .update(bots)
        .set({ status: 'stopped', reason, stoppedAt: now, updatedAt: now })
        .where(and(eq(bots.id, botId), ne(bots.status, 'stopped')))
        .returning({ id: bots.id });
      if (stopped.length === 0) return false;
      await tx.insert(botEvents).values({ tenantId: ctx.tenantId, botId, kind: 'stopped', message: reason, at: now });
      await recordAudit(tx, ctx, { action: 'agents.bot-stopped', target: botId, data: {} });
      return true;
    });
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
