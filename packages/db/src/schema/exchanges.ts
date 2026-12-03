import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { wallets } from './portfolio.ts';
import { tenants } from './tenancy.ts';

/**
 * Exchange accounts of a workspace (Fase 8a, ADR 0027): the API credentials sealed for the worker
 * (only the worker can open them), never returned. Tenant table with forced RLS.
 */
export const exchangeAccounts = pgTable(
  'exchange_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** `htx`, `binance`, `bybit`, `okx`. */
    exchange: text('exchange').notNull(),
    label: text('label').notNull(),
    /** Last characters of the API key, to recognise it. */
    keyHint: text('key_hint').notNull(),
    /** Sealed box of `{ apiKey, secret, passphrase? }` (ADR 0027); empty once a key is refused. */
    credentials: text('credentials').notNull(),
    /** `pending` until the worker checked the key, then `ok`, `refused` or `error`. */
    status: text('status').notNull().default('pending'),
    /** What the exchange says the key may do: `{ read, trade, withdraw }`. */
    permissions: jsonb('permissions'),
    statusDetail: text('status_detail'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    /** The wallet its balances are stored under (block 8a-3). */
    walletId: uuid('wallet_id').references(() => wallets.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('exchange_accounts_tenant_idx').on(t.tenantId),
    check('exchange_accounts_exchange', sql`${t.exchange} IN ('htx', 'binance', 'bybit', 'okx')`),
    check('exchange_accounts_status', sql`${t.status} IN ('pending', 'ok', 'refused', 'error')`),
  ],
);
