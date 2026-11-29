import { numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Guarded views over tenant hypertables (ADR 0004). They are created by the security migration,
 * NOT by drizzle-kit: this file is intentionally outside `schema/`, so `drizzle-kit generate`
 * never tries to create them as tables. The views are auto-updatable, so Drizzle can
 * select from and insert into them like tables.
 */
export const tenantBalanceSnapshots = pgTable('tenant_balance_snapshots', {
  tenantId: uuid('tenant_id').notNull(),
  walletId: uuid('wallet_id').notNull(),
  assetId: text('asset_id').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  raw: numeric('raw', { precision: 78, scale: 0 }).notNull(),
  decimals: numeric('decimals', { precision: 3, scale: 0 }).notNull(),
  source: text('source').notNull(),
});
