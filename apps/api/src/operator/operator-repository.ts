import { inviteAllowed, withUser, type Database } from '@defigents/db';
import { sql } from 'drizzle-orm';
import type { JobStatusRow } from './operator-system.ts';
import type { ScanRow } from './operator-scans.ts';

/** A timestamp as the driver gives it. */
type Stamp = Date | string;

interface Row extends Record<string, unknown> {
  tenant_id: string;
  tenant_name: string;
  owner_name: string | null;
  wallet_id: string;
  wallet_label: string;
  family: string;
  managed: boolean;
  wallet_created_at: Stamp;
  chains_checked_at: Stamp | null;
  last_snapshot_at: Stamp | null;
  chain_id: string | null;
  chain_name: string | null;
  history_complete: boolean | null;
  history_error: string | null;
  history_updated_at: Stamp | null;
  history_synced_at: Stamp | null;
  transactions: string | number;
}

interface JobRow extends Record<string, unknown> {
  job: string;
  queue: string;
  last_started_at: Stamp;
  last_finished_at: Stamp;
  last_ok: boolean;
  last_result: string | number | null;
  last_error: string | null;
  last_success_at: Stamp | null;
  last_failure_at: Stamp | null;
  runs: string | number;
  failures: string | number;
}

const date = (value: Stamp | null): Date | null => (value === null ? null : new Date(value));

/**
 * What the operator page reads (ADR 0031): only through the definer function, which answers the
 * platform's own account and nobody else. Undefined for any other account.
 */
export class OperatorRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  scans(userId: string): Promise<ScanRow[] | undefined> {
    return withUser(this.#db, userId, async (tx) => {
      if (!(await inviteAllowed(tx))) return undefined;
      const { rows } = await tx.execute<Row>(sql`SELECT * FROM app.operator_scans()`);
      return rows.map((r) => ({
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        ownerName: r.owner_name,
        walletId: r.wallet_id,
        walletLabel: r.wallet_label,
        family: r.family,
        managed: r.managed,
        walletCreatedAt: new Date(r.wallet_created_at),
        chainsCheckedAt: date(r.chains_checked_at),
        lastSnapshotAt: date(r.last_snapshot_at),
        chainId: r.chain_id,
        chainName: r.chain_name,
        historyComplete: r.history_complete,
        historyError: r.history_error,
        historyUpdatedAt: date(r.history_updated_at),
        historySyncedAt: date(r.history_synced_at),
        transactions: Number(r.transactions),
      }));
    });
  }

  /** How each kind of background job went, and the database's size; undefined for any other account. */
  system(userId: string): Promise<{ jobs: JobStatusRow[]; databaseBytes: number } | undefined> {
    return withUser(this.#db, userId, async (tx) => {
      if (!(await inviteAllowed(tx))) return undefined;
      const { rows } = await tx.execute<JobRow>(sql`SELECT * FROM job_status ORDER BY job`);
      const { rows: size } = await tx.execute<{ bytes: string | number }>(
        sql`SELECT pg_database_size(current_database()) AS bytes`,
      );
      return {
        jobs: rows.map((r) => ({
          job: r.job,
          queue: r.queue,
          lastStartedAt: new Date(r.last_started_at),
          lastFinishedAt: new Date(r.last_finished_at),
          lastOk: r.last_ok,
          lastResult: r.last_result === null ? null : Number(r.last_result),
          lastError: r.last_error,
          lastSuccessAt: date(r.last_success_at),
          lastFailureAt: date(r.last_failure_at),
          runs: Number(r.runs),
          failures: Number(r.failures),
        })),
        databaseBytes: Number(size[0]?.bytes ?? 0),
      };
    });
  }
}
