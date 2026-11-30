import { sql } from 'drizzle-orm';
import pg from 'pg';
import type { Database, Transaction } from './client.ts';

/**
 * Typed wrappers around the pre-authentication SECURITY DEFINER functions (migration 0003, ADR 0006).
 * Every input is the SHA-256 (hex) of a secret held by the caller, never the secret itself.
 */
type Executor = Database | Transaction;

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  method: string;
  createdAt: Date;
  expiresAt: Date;
  reauthAt: Date | null;
}

interface ResolvedRow extends Record<string, unknown> {
  session_id: string;
  user_id: string;
  method: string;
  created_at: Date | string;
  expires_at: Date | string;
  reauth_at: Date | string | null;
}

/** Live session for a cookie token hash (and slides its idle expiry), or `undefined`. */
export async function resolveSession(
  db: Executor,
  tokenHash: string,
  idleSeconds: number,
): Promise<ResolvedSession | undefined> {
  const result = await db.execute<ResolvedRow>(
    sql`select * from app.session_resolve(${tokenHash}, ${Math.trunc(idleSeconds)}::integer)`,
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    method: row.method,
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
    reauthAt: row.reauth_at === null ? null : new Date(row.reauth_at),
  };
}

/** Consumes a recovery code and returns its owner, or `undefined` if unknown or already used. */
export async function redeemRecoveryCode(db: Executor, codeHash: string): Promise<string | undefined> {
  const result = await db.execute<{ user_id: string | null }>(
    sql`select app.recovery_code_redeem(${codeHash}) as user_id`,
  );
  return result.rows[0]?.user_id ?? undefined;
}

export async function isBootstrapTokenValid(db: Executor, tokenHash: string): Promise<boolean> {
  const result = await db.execute<{ ok: boolean }>(sql`select app.bootstrap_token_check(${tokenHash}) as ok`);
  return result.rows[0]?.ok === true;
}

/** Atomically consumes a bootstrap link for `userId`; `false` if already used or expired. */
export async function consumeBootstrapToken(db: Executor, tokenHash: string, userId: string): Promise<boolean> {
  const result = await db.execute<{ ok: boolean }>(
    sql`select app.bootstrap_token_consume(${tokenHash}, ${userId}::uuid) as ok`,
  );
  return result.rows[0]?.ok === true;
}

/** Owner of a valid (unused, unexpired) device link, or `undefined` (ADR 0015). */
export async function deviceLinkOwner(db: Executor, tokenHash: string): Promise<string | undefined> {
  const result = await db.execute<{ user_id: string | null }>(
    sql`select app.device_link_check(${tokenHash}) as user_id`,
  );
  return result.rows[0]?.user_id ?? undefined;
}

/** Atomically consumes a device link and returns its owner; `undefined` if already used or expired. */
export async function consumeDeviceLink(db: Executor, tokenHash: string): Promise<string | undefined> {
  const result = await db.execute<{ user_id: string | null }>(
    sql`select app.device_link_consume(${tokenHash}) as user_id`,
  );
  return result.rows[0]?.user_id ?? undefined;
}

/** Stores a new bootstrap link. Owner connection only (CLI): the app role cannot write this table. */
export async function createBootstrapToken(
  ownerConnectionString: string,
  tokenHash: string,
  expiresAt: Date,
): Promise<void> {
  const client = new pg.Client({ connectionString: ownerConnectionString, application_name: 'defigents-bootstrap' });
  await client.connect();
  try {
    await client.query('INSERT INTO bootstrap_tokens (token_hash, expires_at) VALUES ($1, $2)', [tokenHash, expiresAt]);
  } finally {
    await client.end();
  }
}
