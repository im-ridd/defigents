import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { wallets } from './portfolio.ts';
import { tenants, users } from './tenancy.ts';

/**
 * Agents (ADR 0039, 0040, 0041): managed wallets whose keys the signer holds.
 * Security (RLS, grants, the signer role) lives in the hand-written migration next to these tables.
 */

/** A workspace that turned Agents on, after accepting the risk notice of a given version. */
export const agentsActivations = pgTable('agents_activations', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  noticeVersion: integer('notice_version').notNull(),
  activatedBy: uuid('activated_by').references(() => users.id, { onDelete: 'set null' }),
  activatedAt: timestamp('activated_at', { withTimezone: true }).notNull().defaultNow(),
  /** "Pause all" (ADR 0041, 0042): while set the signer signs no new risk for the workspace. */
  pausedAt: timestamp('paused_at', { withTimezone: true }),
});

/**
 * Managed wallets (tenant table, forced RLS): public data only. `pending` from the moment the row
 * exists (the signer's key needs it) until the user confirmed the words of a created phrase, or the
 * import finished; addresses are shown only once `active`.
 */
export const managedWallets = pgTable(
  'managed_wallets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** `trading`, `airdrops`, `arbitrage`, `funding`, `other`. */
    goal: text('goal').notNull(),
    /** `created` in the app or `imported` (the key may exist elsewhere too). */
    origin: text('origin').notNull(),
    /** `pending` (phrase not confirmed yet) or `active`. */
    state: text('state').notNull().default('pending'),
    evmAddress: text('evm_address'),
    solanaAddress: text('solana_address'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    lastExportedAt: timestamp('last_exported_at', { withTimezone: true }),
    /** Paused by the user (kill switch, ADR 0039, 0042): no new risk, only cancels and closing orders. */
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('managed_wallets_tenant_idx').on(t.tenantId),
    // Target of managed_keys' (tenant, wallet) key: a key row always matches its wallet's tenant.
    unique('managed_wallets_tenant_id_key').on(t.tenantId, t.id),
    uniqueIndex('managed_wallets_evm_idx')
      .on(t.tenantId, t.evmAddress)
      .where(sql`${t.evmAddress} IS NOT NULL`),
    uniqueIndex('managed_wallets_solana_idx')
      .on(t.tenantId, t.solanaAddress)
      .where(sql`${t.solanaAddress} IS NOT NULL`),
    check('managed_wallets_name', sql`length(${t.name}) BETWEEN 1 AND 60`),
    check('managed_wallets_goal', sql`${t.goal} IN ('trading', 'airdrops', 'arbitrage', 'funding', 'other')`),
    check('managed_wallets_origin', sql`${t.origin} IN ('created', 'imported')`),
    check('managed_wallets_state', sql`${t.state} IN ('pending', 'active')`),
    // A pending row exists before the signer has derived its addresses (the key needs the row first).
    check(
      'managed_wallets_address',
      sql`${t.state} = 'pending' OR ${t.evmAddress} IS NOT NULL OR ${t.solanaAddress} IS NOT NULL`,
    ),
    check('managed_wallets_confirmed', sql`${t.state} = 'pending' OR ${t.confirmedAt} IS NOT NULL`),
  ],
);

/**
 * Sealed key material of a managed wallet (ADR 0039): its data key sealed with the platform key and
 * its secret sealed with the data key. Only the signer role reads or writes it; the app role has no
 * privilege at all. Deleting the wallet deletes the key.
 */
export const managedKeys = pgTable(
  'managed_keys',
  {
    walletId: uuid('wallet_id').notNull(),
    tenantId: uuid('tenant_id').notNull(),
    dek: text('dek').notNull(),
    secret: text('secret').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Keyed by (tenant, wallet) like its foreign key: a wallet id under the wrong workspace is simply
    // "no such wallet", never "already has a key".
    primaryKey({ name: 'managed_keys_pkey', columns: [t.tenantId, t.walletId] }),
    foreignKey({
      name: 'managed_keys_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
  ],
);

/**
 * The platform key's public record (ADR 0041), one row: salt, Argon2id parameters and the check
 * value that tells a wrong passphrase. Never the key or the passphrase. Signer role only.
 */
export const signerPlatform = pgTable(
  'signer_platform',
  {
    id: boolean('id').primaryKey().default(true),
    salt: text('salt').notNull(),
    kdf: jsonb('kdf').notNull(),
    checkValue: text('check_value').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('signer_platform_single_row', sql`${t.id}`)],
);

/**
 * The address book of withdrawals (ADR 0039, Agents 2): where a managed wallet may send funds,
 * besides the other managed wallets of the workspace. `active_from` is set by a trigger to 24 hours
 * after the insert, whatever the insert says, so a compromised API cannot bring it forward; the
 * read-only wallets of the workspace enter by a trigger on `wallets`, under the same wait. The signer
 * reads it on its own before signing.
 */
export const withdrawalAddresses = pgTable(
  'withdrawal_addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** `eip155` (lowercase address) or `solana`. */
    family: text('family').notNull(),
    address: text('address').notNull(),
    label: text('label').notNull(),
    /** The read-only wallet it comes from, if any: removing the wallet removes the entry. */
    walletId: uuid('wallet_id').references(() => wallets.id, { onDelete: 'cascade' }),
    activeFrom: timestamp('active_from', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('withdrawal_addresses_unique').on(t.tenantId, t.family, t.address),
    check('withdrawal_addresses_family', sql`${t.family} IN ('eip155', 'solana')`),
    check('withdrawal_addresses_label', sql`length(${t.label}) BETWEEN 1 AND 60`),
  ],
);

/**
 * The managed wallets enabled on Arch (Agents 9-6a, ADR 0060): their account there, a key of the same
 * phrase, and the two addresses its bridge gave to deposit USDC. Arch's server chooses those, so a row
 * is written once and never changed: an address that comes back different stops the deposits.
 */
export const archAccounts = pgTable(
  'arch_accounts',
  {
    walletId: uuid('managed_wallet_id').notNull(),
    tenantId: uuid('tenant_id').notNull(),
    /** The Taproot key, 64 hex characters. */
    address: text('address').notNull(),
    /** Lowercase, the same on every EVM network. */
    evmDepositAddress: text('evm_deposit_address').notNull(),
    solanaDepositAddress: text('solana_deposit_address').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'arch_accounts_pkey', columns: [t.tenantId, t.walletId] }),
    foreignKey({
      name: 'arch_accounts_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    check('arch_accounts_address', sql`${t.address} ~ '^[0-9a-f]{64}$'`),
    check('arch_accounts_evm', sql`${t.evmDepositAddress} ~ '^0x[0-9a-f]{40}$'`),
    check('arch_accounts_solana', sql`${t.solanaDepositAddress} ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'`),
  ],
);

/**
 * What the managed wallets did (Agents 2, the Log tab): one row per transfer, from the moment the API
 * starts preparing it. `preparing` holds the wallet (one at a time, so two sends never share a nonce)
 * until the transaction is sent or refused; the worker then follows it to `confirmed`, `failed` or
 * `dropped`. Amounts are exact base units; `amount` is known once prepared ("max" resolved).
 */
export const agentOperations = pgTable(
  'agent_operations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    /** `transfer`, `venue-deposit` or `venue-withdraw`. */
    kind: text('kind').notNull().default('transfer'),
    /** CAIP-2 chain and CAIP-19 asset. */
    chainId: text('chain_id').notNull(),
    assetId: text('asset_id').notNull(),
    /**
     * The venue a deposit goes to or a withdrawal comes from (ADR 0057). Null for a plain transfer, and
     * for the moves of when each chain had one venue (`venueOfMove`).
     */
    venue: text('venue'),
    amount: numeric('amount', { precision: 78, scale: 0 }),
    destination: text('destination').notNull(),
    /** Expected cost in the chain's coin, base units. */
    fee: numeric('fee', { precision: 78, scale: 0 }),
    status: text('status').notNull().default('preparing'),
    /** Transaction hash (EVM) or signature (Solana), stored before it is broadcast. */
    txHash: text('tx_hash'),
    /** Why it was refused or failed, in English for the user. */
    error: text('error'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * When the USDC of a venue's deposit or withdrawal was seen on the other side (ADR 0052): credited by
     * the venue, or paid to the wallet. Null while it is on its way, and for a plain transfer.
     */
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'agent_operations_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('agent_operations_tenant_idx').on(t.tenantId, t.createdAt),
    uniqueIndex('agent_operations_preparing_idx')
      .on(t.walletId)
      .where(sql`${t.status} = 'preparing'`),
    // Agents 3-5: deposits to a venue (a transfer to its bridge) and withdrawals from it.
    check('agent_operations_kind', sql`${t.kind} IN ('transfer', 'venue-deposit', 'venue-withdraw')`),
    check('agent_operations_status', sql`${t.status} IN ('preparing', 'sent', 'confirmed', 'failed', 'dropped')`),
    // A venue's withdrawal has no transaction of ours: the venue's bridge pays it out on-chain.
    check(
      'agent_operations_sent',
      sql`${t.status} IN ('preparing', 'failed') OR ${t.txHash} IS NOT NULL OR ${t.kind} = 'venue-withdraw'`,
    ),
  ],
);
