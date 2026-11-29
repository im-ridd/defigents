import { sql } from 'drizzle-orm';
import { index, numeric, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenancy.ts';

/** TENANT tables: `tenant_id` + forced RLS (security migration). */

export const walletKind = pgEnum('wallet_kind', ['read-only', 'execution']);

export const wallets = pgTable(
  'wallets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** CAIP-10 account id, e.g. `eip155:42161:0xabc…` (ADR 0003). */
    accountId: text('account_id').notNull(),
    label: text('label').notNull(),
    kind: walletKind('kind').notNull().default('read-only'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('wallets_tenant_account_unique').on(t.tenantId, t.accountId)],
);

/**
 * Balance history: a TimescaleDB hypertable partitioned on `ts` (security migration).
 * The application never touches this table: it uses the guarded view `tenant_balance_snapshots`
 * (src/views.ts), because RLS is not inherited by hypertable chunks (ADR 0004).
 */
export const balanceSnapshots = pgTable(
  'balance_snapshots',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    /** CAIP-19 asset id. */
    assetId: text('asset_id').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    /** Amount in base units (exact integer, ADR 0003). */
    raw: numeric('raw', { precision: 78, scale: 0 }).notNull(),
    decimals: numeric('decimals', { precision: 3, scale: 0 }).notNull(),
    /** Provider that produced the value (provenance, ADR 0002). */
    source: text('source').notNull(),
  },
  (t) => [
    // Hypertable unique constraints must include the partition column `ts`.
    primaryKey({ columns: [t.tenantId, t.walletId, t.assetId, t.ts] }),
    index('balance_snapshots_wallet_ts_idx').on(t.walletId, t.ts),
  ],
);
