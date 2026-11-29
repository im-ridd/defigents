import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * GLOBAL tables (ADR 0004): reference data shared by every tenant, no `tenant_id`, no RLS.
 * The application role can only read them; they are written by migrations and, later, by the worker.
 */
export const chains = pgTable('chains', {
  /** CAIP-2 chain id, e.g. `eip155:42161`. */
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Chain family: evm, solana, graphene... */
  family: text('family').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
