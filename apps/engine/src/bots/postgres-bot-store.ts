import { schema, withTenant, type Database } from '@defigents/db';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import type { WalletRef } from '../store.ts';
import type { BotMode, BotStatus, BotStore, BotWrite, StoredBot } from './bot-store.ts';

const { bots, botState, botTrades, botEquity, botEvents } = schema;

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

  async bots(ref: WalletRef): Promise<StoredBot[]> {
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
          state: botState.state,
          createdAt: bots.createdAt,
        })
        .from(bots)
        .leftJoin(botState, eq(botState.botId, bots.id))
        .where(and(eq(bots.walletId, ref.walletId), or(ne(bots.status, 'stopped'), STOPPED_WITH_POSITION))),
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
    });
  }

  async stop(ref: WalletRef, botId: string, reason: string): Promise<void> {
    await withTenant(this.#db, ref, async (tx) => {
      const now = new Date();
      const stopped = await tx
        .update(bots)
        .set({ status: 'stopped', reason, stoppedAt: now, updatedAt: now })
        .where(and(eq(bots.id, botId), ne(bots.status, 'stopped')))
        .returning({ id: bots.id });
      if (stopped.length === 0) return;
      await tx.insert(botEvents).values({ tenantId: ref.tenantId, botId, kind: 'stopped', message: reason, at: now });
    });
  }
}
