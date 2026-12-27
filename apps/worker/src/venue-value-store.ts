import type { VenueValuePoint } from '@defigents/core';
import { schema, withTenant, type Database } from '@defigents/db';
import { and, eq, sql } from 'drizzle-orm';
import type { VenueValueStore, VenueValueTarget } from './jobs/venue-values.ts';

/** VenueValueStore on Postgres, inside `withTenant` (ADR 0004). */
export class PostgresVenueValueStore implements VenueValueStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async hasVenueValues(target: VenueValueTarget): Promise<boolean> {
    const v = schema.venueAccountValues;
    const rows = await withTenant(this.#db, { tenantId: target.tenantId }, (tx) =>
      tx
        .select({ at: v.at })
        .from(v)
        .where(and(eq(v.walletId, target.managedWalletId), eq(v.venue, target.venue), eq(v.network, target.network)))
        .limit(1),
    );
    return rows.length > 0;
  }

  /** The wallet's account on Arch, once enabled there. */
  async archAddress(wallet: Pick<VenueValueTarget, 'tenantId' | 'managedWalletId'>): Promise<string | undefined> {
    const { archAccounts } = schema;
    const [row] = await withTenant(this.#db, { tenantId: wallet.tenantId }, (tx) =>
      tx
        .select({ address: archAccounts.address })
        .from(archAccounts)
        .where(eq(archAccounts.walletId, wallet.managedWalletId)),
    );
    return row?.address;
  }

  async saveVenueValues(
    target: VenueValueTarget,
    past: readonly VenueValuePoint[],
    current: VenueValuePoint,
  ): Promise<void> {
    const v = schema.venueAccountValues;
    const row = (p: VenueValuePoint) => ({
      tenantId: target.tenantId,
      walletId: target.managedWalletId,
      venue: target.venue,
      network: target.network,
      at: p.at,
      value: p.value,
    });
    await withTenant(this.#db, { tenantId: target.tenantId }, async (tx) => {
      if (past.length > 0) await tx.insert(v).values(past.map(row)).onConflictDoNothing();
      await tx
        .insert(v)
        .values(row(current))
        .onConflictDoUpdate({ target: [v.walletId, v.venue, v.network, v.at], set: { value: sql`excluded.value` } });
    });
  }
}
