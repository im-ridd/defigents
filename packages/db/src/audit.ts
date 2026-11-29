import { sql } from 'drizzle-orm';
import type { Transaction } from './client.ts';
import type { TenantContext } from './context.ts';
import { auditLog } from './schema/index.ts';

export interface AuditEvent {
  /** Dotted, stable action name, e.g. `wallet.added`, `signer.unlocked`, `policy.updated`. */
  action: string;
  /** What the action is about, e.g. a CAIP-10 account id or a strategy id. */
  target?: string;
  /** Extra details. Never put secrets here: the log is permanent. */
  data?: Record<string, unknown>;
}

export interface AuditRecord {
  seq: bigint;
  hash: string;
}

/** Appends an event to the tenant's audit chain. Must run inside `withTenant` for the same tenant. */
export async function recordAudit(tx: Transaction, ctx: TenantContext, event: AuditEvent): Promise<AuditRecord> {
  const [row] = await tx
    .insert(auditLog)
    .values({
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId ?? null,
      action: event.action,
      target: event.target ?? null,
      data: event.data ?? {},
    })
    .returning({ seq: auditLog.seq, hash: auditLog.hash });
  if (!row) throw new Error('audit insert returned no row');
  return row;
}

/**
 * Recomputes the tenant's hash chain in the database.
 * Returns `undefined` when intact, otherwise the first `seq` that does not verify.
 */
export async function verifyAuditChain(tx: Transaction, tenantId: string): Promise<bigint | undefined> {
  const result = await tx.execute<{ broken: string | null }>(sql`select app.audit_verify(${tenantId}::uuid) as broken`);
  const broken = result.rows[0]?.broken ?? null;
  return broken === null ? undefined : BigInt(broken);
}
