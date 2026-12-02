import { index, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { chains } from './global.ts';
import { wallets } from './portfolio.ts';
import { tenants } from './tenancy.ts';

/**
 * Positions of the wallets (Fase 3): staking, delegations, lending, liquidity. The latest reading
 * only (replaced at every snapshot of the wallet); figures in `data` are exact base units as
 * strings. Tenant table with forced RLS.
 */
export const positions = pgTable(
  'positions',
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
    /** Stable within the wallet and chain, e.g. `power`. */
    key: text('key').notNull(),
    kind: text('kind').notNull(),
    protocol: text('protocol').notNull(),
    label: text('label').notNull(),
    data: jsonb('data').notNull(),
    source: text('source').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.walletId, t.chainId, t.key] }), index('positions_tenant_idx').on(t.tenantId)],
);

/**
 * Protocols a workspace trusts or hides in the yield suggestions (ADR 0020, block 3e-2): trusted
 * ones lose their warnings and come back if left out by default, hidden ones are never suggested.
 * Tenant table with forced RLS.
 */
export const protocolPreferences = pgTable(
  'protocol_preferences',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    protocol: text('protocol').notNull(),
    /** `trusted` or `hidden`. */
    choice: text('choice').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.protocol] })],
);
