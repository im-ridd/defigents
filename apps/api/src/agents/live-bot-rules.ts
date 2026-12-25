import { schema, type TenantContext, type Transaction } from '@defigents/db';
import { and, eq, inArray, like, ne, or, sql } from 'drizzle-orm';
import { BotActiveError } from '../errors.ts';

const { bots, botEvents, botState, managedWallets } = schema;

/**
 * What the user's own trading does to the wallet's live bot (Agents 4-7, choice 4), inside the
 * transaction that writes it: an order that opens risk is refused while a live bot trades on the
 * wallet; a close, exits, a cancel of the bot's orders or a flatten pause it.
 */

export const NOT_STOPPED = ne(bots.status, 'stopped');

/** Where manual orders pause the live bots: some wallets, maybe one venue or market, maybe some bots. */
export interface LiveBotScope {
  readonly walletIds: readonly string[];
  /** The bots that trade on this venue. */
  readonly venue?: string;
  readonly market?: string;
  readonly botIds?: readonly string[];
}

/** Refuses an order that opens risk while a live bot trades on the wallet (running or paused). */
export async function refuseLiveBot(tx: Transaction, walletId: string): Promise<void> {
  const [live] = await tx
    .select({ id: bots.id })
    .from(bots)
    .where(and(eq(bots.walletId, walletId), eq(bots.mode, 'live'), NOT_STOPPED))
    .limit(1);
  if (live !== undefined) throw new BotActiveError();
}

/** A live bot just stopped whose orders or position the engine is still closing (it takes minutes). */
const STILL_STOPPING = sql`(${bots.status} = 'stopped' AND ${bots.mode} = 'live'
  AND ${bots.stoppedAt} > now() - interval '1 day'
  AND coalesce(${botState.state} ->> 'finished', 'false') <> 'true')`;

/**
 * Refuses to delete a wallet while a bot runs on it, in paper or live, paused included: the bot
 * would go with it, and a live one would leave its position without the engine's exits. The wallet's
 * row is locked first, so no bot starts on it meanwhile.
 */
export async function refuseWalletWithBots(tx: Transaction, walletId: string): Promise<void> {
  await tx.select({ id: managedWallets.id }).from(managedWallets).where(eq(managedWallets.id, walletId)).for('update');
  const [bot] = await tx
    .select({ status: bots.status })
    .from(bots)
    .leftJoin(botState, eq(botState.botId, bots.id))
    .where(and(eq(bots.walletId, walletId), or(NOT_STOPPED, STILL_STOPPING)))
    .orderBy(sql`${bots.status} = 'stopped'`)
    .limit(1);
  if (bot === undefined) return;
  throw new BotActiveError(
    bot.status === 'stopped'
      ? 'A bot on this wallet is still closing its orders: try again in a few minutes'
      : 'Bots are active on this wallet: stop its bots first',
  );
}

/**
 * Pauses the running live bots in the scope, with the reason in their log: the user acted on their
 * wallet (a close, exits, a cancel, a flatten). They do not start again on their own.
 */
export async function pauseLiveBots(
  tx: Transaction,
  ctx: TenantContext,
  scope: LiveBotScope,
  reason: string,
): Promise<void> {
  if (scope.walletIds.length === 0) return;
  const now = new Date();
  const paused = await tx
    .update(bots)
    .set({ status: 'paused', reason, updatedAt: now })
    .where(
      and(
        inArray(bots.walletId, [...scope.walletIds]),
        eq(bots.mode, 'live'),
        eq(bots.status, 'running'),
        ...(scope.venue === undefined ? [] : [like(bots.market, `${scope.venue}/%`)]),
        ...(scope.market === undefined ? [] : [eq(bots.market, scope.market)]),
        ...(scope.botIds === undefined ? [] : [inArray(bots.id, [...scope.botIds])]),
      ),
    )
    .returning({ id: bots.id });
  if (paused.length === 0) return;
  await tx
    .insert(botEvents)
    .values(paused.map((p) => ({ tenantId: ctx.tenantId, botId: p.id, kind: 'paused', message: reason, at: now })));
}
