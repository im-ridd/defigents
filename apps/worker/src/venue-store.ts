import { AIRDROP_VENUES, VENUE_WALLETS, type AirdropVenue, type VenueAccount, type VenueFill } from '@defigents/core';
import { listWalletRefs, schema, withTenant, type Database } from '@defigents/db';
import { and, eq, sql } from 'drizzle-orm';
import type { VenueProgress, VenueStore, VenueTarget } from './jobs/venue-jobs.ts';

const isVenue = (value: string): value is AirdropVenue => (AIRDROP_VENUES as readonly string[]).includes(value);

/** VenueStore on Postgres: the tenants' data read and written tenant by tenant inside `withTenant` (ADR 0004). */
export class PostgresVenueStore implements VenueStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async targets(): Promise<VenueTarget[]> {
    const tenants = new Set((await listWalletRefs(this.#db)).map((r) => r.tenantId));
    const targets: VenueTarget[] = [];
    for (const tenantId of tenants) {
      const { rows } = await withTenant(this.#db, { tenantId }, (tx) =>
        tx.execute<{ wallet_id: string; address: string; venue: string; namespace: string }>(sql`
          SELECT DISTINCT w.id AS wallet_id, w.address, w.namespace, p.venue
            FROM airdrop_tracking t
            JOIN airdrop_projects p ON p.id = t.project_id
            JOIN wallets w ON cardinality(t.wallet_ids) = 0 OR w.id = ANY (t.wallet_ids)
           WHERE p.venue IS NOT NULL AND t.state <> 'skipped'
           ORDER BY w.id`),
      );
      for (const row of rows) {
        if (!isVenue(row.venue) || VENUE_WALLETS[row.venue] !== row.namespace) continue;
        targets.push({ tenantId, walletId: row.wallet_id, address: row.address, venue: row.venue });
      }
    }
    return targets;
  }

  async progress(target: VenueTarget): Promise<VenueProgress | null> {
    const a = schema.venueAccounts;
    const [row] = await withTenant(this.#db, { tenantId: target.tenantId }, (tx) =>
      tx
        .select({ newestAt: a.newestAt, resumeAt: a.resumeAt, complete: a.complete })
        .from(a)
        .where(and(eq(a.walletId, target.walletId), eq(a.venue, target.venue))),
    );
    return row ?? null;
  }

  async saveFills(target: VenueTarget, fills: readonly VenueFill[]): Promise<void> {
    if (fills.length === 0) return;
    const base = { tenantId: target.tenantId, walletId: target.walletId, venue: target.venue };
    await withTenant(this.#db, { tenantId: target.tenantId }, (tx) =>
      tx
        .insert(schema.venueFills)
        .values(
          fills.map((f) => ({
            ...base,
            fillId: f.id,
            at: f.at,
            notionalUsd: f.notionalUsd,
            feeUsd: f.feeUsd,
            pnlUsd: f.pnlUsd,
          })),
        )
        .onConflictDoNothing(),
    );
  }

  async saveAccount(target: VenueTarget, account: VenueAccount | null, progress: VenueProgress | null): Promise<void> {
    const values = {
      found: account !== null,
      equityUsd: account?.equityUsd ?? null,
      pnlUsd: account?.pnlUsd ?? null,
      newestAt: progress?.newestAt ?? null,
      resumeAt: progress?.resumeAt ?? null,
      complete: progress?.complete ?? false,
      checkedAt: new Date(),
    };
    await withTenant(this.#db, { tenantId: target.tenantId }, (tx) =>
      tx
        .insert(schema.venueAccounts)
        .values({ tenantId: target.tenantId, walletId: target.walletId, venue: target.venue, ...values })
        .onConflictDoUpdate({ target: [schema.venueAccounts.walletId, schema.venueAccounts.venue], set: values }),
    );
  }
}
