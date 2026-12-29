import { randomInt, randomUUID } from 'node:crypto';
import { alertDelivered, createTelegramLinkCode, dueAlerts, linkTelegramChat } from './alerts.ts';
import type { Database } from './client.ts';
import { withTenant, withUser } from './context.ts';
import { bootstrapTokens, memberships, users } from './schema/index.ts';

/**
 * A member of a workspace with a Telegram chat, for the tests of what is told (any package). Test-only:
 * exported as `@defigents/db/testing/telegram`.
 */
export interface TelegramMember {
  /**
   * The alerts raised since the last call, in the order they are sent; only those of one kind when given: the
   * platform's own account also hears what the other tests running now raise.
   */
  readonly told: (only?: string) => Promise<{ readonly kind: string; readonly data: unknown }[]>;
}

/** `owner`, a connection of the database's owner, makes them the platform's own account (ADR 0031). */
export async function telegramMember(db: Database, tenantId: string, owner?: Database): Promise<TelegramMember> {
  const userId = randomUUID();
  const chatId = String(randomInt(1, 2 ** 47));
  await withTenant(db, { tenantId, userId }, async (tx) => {
    await tx.insert(users).values({ id: userId, displayName: 'Member' });
    await tx.insert(memberships).values({ tenantId, userId, role: 'owner' });
  });
  await owner?.insert(bootstrapTokens).values({ tokenHash: randomUUID(), expiresAt: new Date(), usedBy: userId });
  const code = randomUUID();
  await withUser(db, userId, (tx) => createTelegramLinkCode(tx, userId, code, new Date(Date.now() + 60_000)));
  await linkTelegramChat(db, code, chatId, undefined);
  return {
    told: async (only) => {
      const mine = (await dueAlerts(db, 100)).filter((a) => a.chatId === chatId);
      for (const { id } of mine) await alertDelivered(db, id, 'sent', undefined);
      return mine.filter(({ kind }) => only === undefined || kind === only).map(({ kind, data }) => ({ kind, data }));
    },
  };
}
