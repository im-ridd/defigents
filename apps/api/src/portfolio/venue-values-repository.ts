import { decimal } from '@defigents/core';
import { withTenant, type Database, type TenantContext } from '@defigents/db';
import { sql, type SQL } from 'drizzle-orm';
import type { VenueValueRow } from './venue-values.ts';
import type { WalletScope } from './wallet-scope.ts';

interface Row extends Record<string, unknown> {
  managed_wallet_id: string;
  venue: string;
  at: Date | string;
  value: string;
}

const toRow = (r: Row): VenueValueRow => ({
  managedWalletId: r.managed_wallet_id,
  venue: r.venue,
  at: r.at instanceof Date ? r.at : new Date(r.at),
  value: decimal(r.value),
});

/**
 * The venue accounts a scope includes: a managed wallet's own, or those of every wallet of Agents.
 * One wallet and the portfolio of the home include none.
 */
function venueScope(scope: WalletScope): SQL | null {
  if ('managedWalletId' in scope) return sql`v.managed_wallet_id = ${scope.managedWalletId}`;
  if ('group' in scope && scope.group === 'agents') {
    return sql`v.managed_wallet_id IN (SELECT w.managed_wallet_id FROM wallets w WHERE w.managed_wallet_id IS NOT NULL)`;
  }
  return null;
}

/** The values of the managed wallets' venue accounts (Agents 3-10f), on the venues' network in use. */
export class VenueValuesRepository {
  readonly #db: Database;
  readonly #network: string;

  constructor(db: Database, network: 'mainnet' | 'testnet') {
    this.#db = db;
    this.#network = network;
  }

  /** The latest reading of each account in view. */
  async latest(ctx: TenantContext, scope: WalletScope): Promise<VenueValueRow[]> {
    const where = venueScope(scope);
    if (where === null) return [];
    const { rows } = await withTenant(this.#db, ctx, (tx) =>
      tx.execute<Row>(sql`
        SELECT DISTINCT ON (v.managed_wallet_id, v.venue) v.managed_wallet_id, v.venue, v.at, v.value::text AS value
          FROM venue_account_values v
         WHERE v.network = ${this.#network} AND ${where}
         ORDER BY v.managed_wallet_id, v.venue, v.at DESC`),
    );
    return rows.map(toRow);
  }

  /** The readings of a window and the last one before it of each account, oldest first. */
  async between(ctx: TenantContext, scope: WalletScope, from: Date, to: Date): Promise<VenueValueRow[]> {
    const where = venueScope(scope);
    if (where === null) return [];
    const { rows } = await withTenant(this.#db, ctx, (tx) =>
      tx.execute<Row>(sql`
        SELECT * FROM (
          SELECT DISTINCT ON (v.managed_wallet_id, v.venue) v.managed_wallet_id, v.venue, v.at, v.value::text AS value
            FROM venue_account_values v
           WHERE v.network = ${this.#network} AND ${where} AND v.at < ${from}
           ORDER BY v.managed_wallet_id, v.venue, v.at DESC
        ) AS before
        UNION ALL
        SELECT v.managed_wallet_id, v.venue, v.at, v.value::text AS value
          FROM venue_account_values v
         WHERE v.network = ${this.#network} AND ${where} AND v.at >= ${from} AND v.at <= ${to}
        ORDER BY at`),
    );
    return rows.map(toRow);
  }
}
