import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { chains } from './global.ts';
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
    /**
     * A wallet is an address within a chain FAMILY (ADR 0008): CAIP-2 namespace (`eip155`, `solana`,
     * `steem`...) plus the address, account name or, for Bitcoin, extended public key.
     * EVM addresses are lowercase.
     */
    namespace: text('namespace').notNull(),
    address: text('address').notNull(),
    /** Last automatic discovery of the chains where the wallet is active (`wallet_chains`). */
    chainsCheckedAt: timestamp('chains_checked_at', { withTimezone: true }),
    label: text('label').notNull(),
    kind: walletKind('kind').notNull().default('read-only'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * The Agents wallet this address belongs to (ADR 0039, release 1b): its key is held by the signer and the
     * wallet is read like any other, but shown in a group of its own. The foreign key `(tenant_id,
     * managed_wallet_id)` lives in the hand-written migration (ON DELETE SET NULL of this column only).
     */
    managedWalletId: uuid('managed_wallet_id'),
  },
  (t) => [
    unique('wallets_tenant_address_unique').on(t.tenantId, t.namespace, t.address),
    index('wallets_managed_wallet_idx')
      .on(t.managedWalletId)
      .where(sql`${t.managedWalletId} IS NOT NULL`),
    check('wallets_managed_kind', sql`${t.managedWalletId} IS NULL OR ${t.kind} = 'execution'`),
  ],
);

/** Chains of the wallet's family where it was found active (automatic discovery, ADR 0008). */
export const walletChains = pgTable(
  'wallet_chains',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    chainId: text('chain_id')
      .notNull()
      .references(() => chains.id),
    /** Provider that detected the activity. */
    source: text('source').notNull(),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Since when the wallet holds nothing real there (no native coin, only spam or nothing): not read
     * at every snapshot nor its history, until a later discovery finds holdings again. Null: active.
     */
    dormantSince: timestamp('dormant_since', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.walletId, t.chainId] }), index('wallet_chains_tenant_idx').on(t.tenantId)],
);

/**
 * One row per balance snapshot of a wallet. Balances absent from `balance_snapshots` at `ts` are
 * zero ONLY on the chains listed in `covered`: chains in `failed` keep their previous values.
 */
export const balanceSnapshotRuns = pgTable(
  'balance_snapshot_runs',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    covered: text('covered')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** `[{ chainId, reason }]`: reasons are safe to show (no keys, no URLs). */
    failed: jsonb('failed')
      .$type<{ chainId: string; reason: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Providers that answered, per chain: `{ "eip155:1": "alchemy-portfolio" }`. */
    sources: jsonb('sources')
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [
    unique('balance_snapshot_runs_wallet_ts_unique').on(t.walletId, t.ts),
    index('balance_snapshot_runs_tenant_idx').on(t.tenantId),
  ],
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
