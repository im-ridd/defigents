import { DomainError } from '@defigents/core';
import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidContextError extends DomainError {
  readonly code = 'INVALID_CONTEXT';
}

/** Who is acting and on which tenant. Every query on tenant data runs inside one of these. */
export interface TenantContext {
  tenantId: string;
  /** Authenticated user; absent for system jobs acting on behalf of the tenant. */
  userId?: string;
}

function ensureUuid(value: string, what: string): void {
  if (!UUID.test(value)) throw new InvalidContextError(`${what} non è un UUID valido`);
}

async function setLocal(tx: Transaction, name: 'app.tenant_id' | 'app.user_id', value: string): Promise<void> {
  // `true` = local to this transaction: the setting disappears at commit/rollback, so pooled
  // connections never leak a tenant context to the next request.
  await tx.execute(sql`select set_config(${name}, ${value}, true)`);
}

/**
 * Runs `fn` in a transaction scoped to one tenant: Row Level Security only shows and accepts
 * rows of `ctx.tenantId`. This is the only supported way to touch tenant tables (ADR 0004).
 */
export async function withTenant<T>(db: Database, ctx: TenantContext, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  ensureUuid(ctx.tenantId, 'tenantId');
  if (ctx.userId !== undefined) ensureUuid(ctx.userId, 'userId');
  return db.transaction(async (tx) => {
    await setLocal(tx, 'app.tenant_id', ctx.tenantId);
    if (ctx.userId !== undefined) await setLocal(tx, 'app.user_id', ctx.userId);
    return fn(tx);
  });
}

/**
 * Runs `fn` with only the user context (no tenant): used right after login to list the
 * tenants the user belongs to, and to create the user's own record.
 */
export async function withUser<T>(db: Database, userId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  ensureUuid(userId, 'userId');
  return db.transaction(async (tx) => {
    await setLocal(tx, 'app.user_id', userId);
    return fn(tx);
  });
}
