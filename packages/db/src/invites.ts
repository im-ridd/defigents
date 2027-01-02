import { desc, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { signupChoices } from './schema/index.ts';

/**
 * Typed wrappers around the invite functions (migration 0012, ADR 0014). Each one acts for the
 * signed-in user, so it must run inside `withUser`. Invites are stored by token hash, never by token.
 */

/** Pending invites per user, enforced by `app.invite_create`. */
export const MAX_PENDING_INVITES = 5;

export interface InviteRecord {
  id: string;
  note: string | null;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
}

/** pg returns timestamps as Date, or as text with some type parsers. */
type Timestamp = Date | string;

interface InviteRow extends Record<string, unknown> {
  id: string;
  note: string | null;
  created_at: Timestamp;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  revoked_at: Timestamp | null;
}

const dateOrNull = (value: Timestamp | null): Date | null => (value === null ? null : new Date(value));

/** True when the signed-in user may invite (their account came from a CLI link). */
export async function inviteAllowed(tx: Transaction): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`select app.invite_allowed() as ok`);
  return result.rows[0]?.ok === true;
}

/** The signed-in user's invites, newest first. */
export async function listInvites(tx: Transaction): Promise<InviteRecord[]> {
  const result = await tx.execute<InviteRow>(sql`select * from app.invites_list()`);
  return result.rows.map((row) => ({
    id: row.id,
    note: row.note,
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
    usedAt: dateOrNull(row.used_at),
    revokedAt: dateOrNull(row.revoked_at),
  }));
}

/**
 * Stores an invite and returns its id. Throws SQLSTATE 42501 when the user may not invite and
 * 54000 when `MAX_PENDING_INVITES` are already pending (read them with `databaseError`).
 */
export async function createInvite(tx: Transaction, tokenHash: string, note: string | null): Promise<string> {
  const result = await tx.execute<{ id: string }>(sql`select app.invite_create(${tokenHash}, ${note}) as id`);
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('invite_create returned no id');
  return id;
}

/** Revokes a pending invite of the signed-in user; false when it is not theirs or no longer pending. */
export async function revokeInvite(tx: Transaction, inviteId: string): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`select app.invite_revoke(${inviteId}::uuid) as ok`);
  return result.rows[0]?.ok === true;
}

/** Whether anybody may make an account now, without an invite. */
export async function isSignupOpen(db: Database | Transaction): Promise<boolean> {
  const [row] = await db
    .select({ open: signupChoices.open })
    .from(signupChoices)
    .orderBy(desc(signupChoices.id))
    .limit(1);
  return row?.open === true;
}

/** False when the signed-in user is not the platform's own account. */
export async function chooseSignup(tx: Transaction, open: boolean): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`select app.choose_signup(${open}) as ok`);
  return result.rows[0]?.ok === true;
}

/**
 * Lets the user of this transaction in without an invite, and writes them among those of the operator. False when
 * sign-up is closed, or too many came in a day.
 */
export async function takeOpenSignup(tx: Transaction, name: string): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`select app.signup_take(${name}) as ok`);
  return result.rows[0]?.ok === true;
}
