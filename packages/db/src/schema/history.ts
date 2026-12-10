import {
  bigint,
  boolean,
  foreignKey,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { chains } from './global.ts';
import { wallets } from './portfolio.ts';
import { tenants } from './tenancy.ts';

/**
 * Transaction history of the wallets (Fase 4, ADR 0017). Tenant tables with forced RLS. Amounts
 * are exact base units (numeric 78,0): `delta` is signed, the fee is in the chain's native asset.
 */
export const walletTransactions = pgTable(
  'wallet_transactions',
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
    hash: text('hash').notNull(),
    blockNumber: bigint('block_number', { mode: 'bigint' }).notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    /** `success` or `failed`. */
    status: text('status').notNull(),
    /** `send`, `receive`, `swap`, `contract` or `failed`. */
    kind: text('kind').notNull(),
    fee: numeric('fee', { precision: 78, scale: 0 }),
    feeAssetId: text('fee_asset_id').notNull(),
    counterparty: text('counterparty'),
    /**
     * Programs called (Solana, Fase 2 A4; see LedgerTransaction.programs). Null where the chain has
     * none or the transaction was stored before they were read.
     */
    programs: text('programs').array(),
    /** False when native movements may be missing (see LedgerTransaction.complete). */
    complete: boolean('complete').notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.walletId, t.chainId, t.hash] }),
    index('wallet_transactions_tenant_ts_idx').on(t.tenantId, t.ts),
    index('wallet_transactions_wallet_ts_idx').on(t.walletId, t.ts),
  ],
);

export const walletMovements = pgTable(
  'wallet_movements',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id').notNull(),
    chainId: text('chain_id').notNull(),
    hash: text('hash').notNull(),
    assetId: text('asset_id').notNull(),
    delta: numeric('delta', { precision: 78, scale: 0 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.walletId, t.chainId, t.hash, t.assetId] }),
    foreignKey({
      columns: [t.walletId, t.chainId, t.hash],
      foreignColumns: [walletTransactions.walletId, walletTransactions.chainId, walletTransactions.hash],
    }).onDelete('cascade'),
    index('wallet_movements_tenant_asset_idx').on(t.tenantId, t.assetId),
  ],
);

/** Progress of the history of one wallet on one chain: opaque to the app, owned by the adapter. */
export const historySync = pgTable(
  'history_sync',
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
    /** Adapter that owns `state`: another adapter starts over. */
    source: text('source').notNull(),
    state: text('state').notNull(),
    /** Read down to the wallet's first transaction (new ones keep arriving). */
    complete: boolean('complete').notNull().default(false),
    lastError: text('last_error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * When a step last read the history up to that moment (errors leave it alone): balances read
     * before it are fully explained by the stored transactions, so the past is rebuilt from them.
     */
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    /** Block up to which every transaction of the wallet is stored, when the adapter knows it. */
    coveredBlock: bigint('covered_block', { mode: 'bigint' }),
    /**
     * Balance check of the native coin (block 4d): checked up to this block, where the balance was
     * `checked_balance`. Null before the first check.
     */
    checkedBlock: bigint('checked_block', { mode: 'bigint' }),
    checkedBalance: numeric('checked_balance', { precision: 78, scale: 0 }),
  },
  (t) => [primaryKey({ columns: [t.walletId, t.chainId] }), index('history_sync_tenant_idx').on(t.tenantId)],
);
