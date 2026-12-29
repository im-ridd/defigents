import type { AlertCategoryName } from '@defigents/api-contract';
import { createTelegramLinkCode, schema, withUser, type Database } from '@defigents/db';
import { eq } from 'drizzle-orm';

const { telegramLinkCodes, telegramLinks } = schema;

export interface TelegramLink {
  username: string | null;
  linkedAt: Date;
  muted: AlertCategoryName[];
}

const CATEGORIES: ReadonlySet<string> = new Set<AlertCategoryName>(['agents', 'swap', 'paper', 'ideas', 'operator']);

function isCategory(value: string): value is AlertCategoryName {
  return CATEGORIES.has(value);
}

/** The signed-in user's Telegram chat (ADR 0043): every query runs under RLS on the user. */
export class TelegramRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async link(userId: string): Promise<TelegramLink | undefined> {
    const [row] = await withUser(this.#db, userId, (tx) =>
      tx
        .select({ username: telegramLinks.username, linkedAt: telegramLinks.linkedAt, muted: telegramLinks.muted })
        .from(telegramLinks)
        .where(eq(telegramLinks.userId, userId)),
    );
    return row === undefined ? undefined : { ...row, muted: row.muted.filter(isCategory) };
  }

  createCode(userId: string, code: string, expiresAt: Date): Promise<void> {
    return withUser(this.#db, userId, (tx) => createTelegramLinkCode(tx, userId, code, expiresAt));
  }

  /** Removes the chat and any code not used yet. */
  unlink(userId: string): Promise<void> {
    return withUser(this.#db, userId, async (tx) => {
      await tx.delete(telegramLinkCodes).where(eq(telegramLinkCodes.userId, userId));
      await tx.delete(telegramLinks).where(eq(telegramLinks.userId, userId));
    });
  }

  /** False when no chat is linked. */
  async setMuted(userId: string, muted: AlertCategoryName[]): Promise<boolean> {
    const rows = await withUser(this.#db, userId, (tx) =>
      tx
        .update(telegramLinks)
        .set({ muted })
        .where(eq(telegramLinks.userId, userId))
        .returning({ userId: telegramLinks.userId }),
    );
    return rows.length > 0;
  }
}
