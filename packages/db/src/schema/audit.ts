import { sql } from 'drizzle-orm';
import { bigint, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenancy.ts';

/**
 * Append-only audit log with a per-tenant hash chain.
 * `seq`, `prev_hash` and `hash` are always overwritten by the `audit_chain` trigger:
 * the defaults below only exist to satisfy the insert type. UPDATE/DELETE/TRUNCATE are
 * refused by trigger and by grants (security migration).
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    seq: bigint('seq', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    actorUserId: uuid('actor_user_id'),
    action: text('action').notNull(),
    target: text('target'),
    data: jsonb('data')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    prevHash: text('prev_hash'),
    hash: text('hash').notNull().default(''),
  },
  (t) => [unique('audit_log_tenant_seq_unique').on(t.tenantId, t.seq)],
);
