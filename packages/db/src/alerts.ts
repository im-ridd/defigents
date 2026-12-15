import { createHash } from 'node:crypto';
import { alertCategory, type Alert } from '@defigents/core';
import { eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { telegramLinkCodes } from './schema/index.ts';

/**
 * Alerts on Telegram (ADR 0043): the definer functions of `defigents_notifier`, shared by the API
 * (which raises some alerts) and the worker (which raises the others, links chats and delivers).
 */
type Executor = Database | Transaction;

/** How often the same fact may be told again, and the key that says it is the same fact. */
export interface AlertOnce {
  readonly dedupKey: string;
  readonly cooldownSeconds: number;
}

/**
 * Queues an alert for the members of the current workspace: call it inside `withTenant`, in the
 * transaction of the fact it tells. Returns how many recipients it was queued for.
 */
export async function raiseAlert(tx: Transaction, alert: Alert, once: AlertOnce): Promise<number> {
  const result = await tx.execute<{ queued: number }>(
    sql`SELECT app.raise_alert(${alert.kind}, ${alertCategory(alert.kind)}, ${once.dedupKey},
      ${JSON.stringify(alert.data)}::jsonb, ${once.cooldownSeconds}) AS queued`,
  );
  return result.rows[0]?.queued ?? 0;
}

/** Queues an alert for the platform's own account (ADR 0031). */
export async function raiseOperatorAlert(db: Executor, alert: Alert, once: AlertOnce): Promise<number> {
  const result = await db.execute<{ queued: number }>(
    sql`SELECT app.raise_operator_alert(${alert.kind}, ${once.dedupKey}, ${JSON.stringify(alert.data)}::jsonb,
      ${once.cooldownSeconds}) AS queued`,
  );
  return result.rows[0]?.queued ?? 0;
}

/** Only the SHA-256 of a link code is stored: the code itself travels once, in the Telegram link. */
function codeHash(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

/**
 * Replaces the user's link codes with a new one (inside `withUser`): only the newest link works.
 */
export async function createTelegramLinkCode(
  tx: Transaction,
  userId: string,
  code: string,
  expiresAt: Date,
): Promise<void> {
  await tx.delete(telegramLinkCodes).where(eq(telegramLinkCodes.userId, userId));
  await tx.insert(telegramLinkCodes).values({ codeHash: codeHash(code), userId, expiresAt });
}

/** `/start <code>`: the user now linked to the chat, or undefined when the code is unknown or expired. */
export async function linkTelegramChat(
  db: Executor,
  code: string,
  chatId: string,
  username: string | undefined,
): Promise<string | undefined> {
  const result = await db.execute<{ user_id: string | null }>(
    sql`SELECT app.telegram_link(${codeHash(code)}, ${chatId}, ${username ?? null}) AS user_id`,
  );
  return result.rows[0]?.user_id ?? undefined;
}

/** `/stop`: false when the chat was not linked. */
export async function unlinkTelegramChat(db: Executor, chatId: string): Promise<boolean> {
  const result = await db.execute<{ removed: boolean }>(sql`SELECT app.telegram_unlink(${chatId}) AS removed`);
  return result.rows[0]?.removed ?? false;
}

/** The user a chat is linked to. */
export async function telegramChatUser(db: Executor, chatId: string): Promise<string | undefined> {
  const result = await db.execute<{ user_id: string | null }>(sql`SELECT app.telegram_chat_user(${chatId}) AS user_id`);
  return result.rows[0]?.user_id ?? undefined;
}

/** An alert to send now; `data` is what the producer wrote, to be checked before rendering. */
export interface DueAlert {
  readonly id: string;
  readonly chatId: string;
  readonly kind: string;
  readonly data: unknown;
  readonly attempts: number;
}

export async function dueAlerts(db: Executor, limit: number): Promise<DueAlert[]> {
  const result = await db.execute<{ id: string; chat_id: string; kind: string; data: unknown; attempts: number }>(
    sql`SELECT id, chat_id, kind, data, attempts FROM app.alerts_due(${limit})`,
  );
  return result.rows.map((r) => ({ id: r.id, chatId: r.chat_id, kind: r.kind, data: r.data, attempts: r.attempts }));
}

/** `retry` waits a minute per attempt made, up to three attempts; `failed` is final. */
export type AlertOutcome = 'sent' | 'retry' | 'failed';

export async function alertDelivered(
  db: Executor,
  id: string,
  outcome: AlertOutcome,
  error: string | undefined,
): Promise<void> {
  await db.execute(sql`SELECT app.alert_delivered(${id}::uuid, ${outcome}, ${error ?? null})`);
}
