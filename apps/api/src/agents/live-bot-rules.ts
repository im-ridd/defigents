import { schema, type TenantContext, type Transaction } from '@defigents/db';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { BotActiveError } from '../errors.ts';

const { bots, botEvents } = schema;

/**
 * What the user's own trading does to the wallet's live bot (Agents 4-7, choice 4), inside the
 * transaction that writes it: an order that opens risk is refused while a live bot trades on the
 * wallet; a close, exits, a cancel of the bot's orders or a flatten pause it.
 */

export const NOT_STOPPED = ne(bots.status, 'stopped');

/** Where manual orders pause the live bots: some wallets, maybe one market, maybe some bots. */
export interface LiveBotScope {
  readonly walletIds: readonly string[];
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
