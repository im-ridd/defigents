import { isPointSource, POINT_SOURCE_WALLETS, type DecimalString } from '@defigents/core';
import { listWalletRefs, schema, withTenant, type Database } from '@defigents/db';
import { and, eq, sql } from 'drizzle-orm';
import type { PointsStore, PointsTarget } from './jobs/points-jobs.ts';

interface TargetRow extends Record<string, unknown> {
  project_id: string;
  points_source: string;
  /** Null for an account on the project (A9): the program checks the address itself. */
  namespace: string | null;
  address: string;
}

/** PointsStore on Postgres: the tenants' data read and written tenant by tenant inside `withTenant` (ADR 0004). */
export class PostgresPointsStore implements PointsStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async targets(): Promise<PointsTarget[]> {
    const tenants = new Set((await listWalletRefs(this.#db)).map((r) => r.tenantId));
    const targets: PointsTarget[] = [];
    for (const tenantId of tenants) {
      // The wallets used for the card, all of them when it names none (as for the venues), and its
      // accounts on the project that are not wallets of the workspace (A9).
      const { rows } = await withTenant(this.#db, { tenantId }, (tx) =>
        tx.execute<TargetRow>(sql`
          SELECT t.project_id, p.points_source, w.namespace, w.address
            FROM airdrop_tracking t
            JOIN airdrop_projects p ON p.id = t.project_id
            JOIN wallets w ON cardinality(t.wallet_ids) = 0 OR w.id = ANY (t.wallet_ids)
           WHERE p.points_source IS NOT NULL AND t.state <> 'skipped'
          UNION
          SELECT t.project_id, p.points_source, NULL, a.value->>'address'
            FROM airdrop_tracking t
            JOIN airdrop_projects p ON p.id = t.project_id
           CROSS JOIN jsonb_array_elements(t.accounts) AS a
           WHERE p.points_source IS NOT NULL AND t.state <> 'skipped'
           ORDER BY 1, 4`),
      );
      const byProject = new Map<string, PointsTarget & { addresses: string[] }>();
      for (const row of rows) {
        if (!isPointSource(row.points_source)) continue;
        if (row.namespace !== null && POINT_SOURCE_WALLETS[row.points_source] !== row.namespace) continue;
        const target = byProject.get(row.project_id) ?? {
          tenantId,
          projectId: row.project_id,
          source: row.points_source,
          addresses: [],
        };
        if (!target.addresses.includes(row.address)) target.addresses.push(row.address);
        byProject.set(row.project_id, target);
      }
      targets.push(...byProject.values());
    }
    return targets;
  }

  async save(target: PointsTarget, points: DecimalString, day: string): Promise<void> {
    const { tenantId, projectId } = target;
    await withTenant(this.#db, { tenantId }, async (tx) => {
      await tx
        .insert(schema.airdropPoints)
        .values({ tenantId, projectId, day, points, source: 'read' })
        .onConflictDoUpdate({
          target: [schema.airdropPoints.tenantId, schema.airdropPoints.projectId, schema.airdropPoints.day],
          set: { points, source: 'read' },
        });
      await tx
        .update(schema.airdropTracking)
        .set({ points })
        .where(and(eq(schema.airdropTracking.tenantId, tenantId), eq(schema.airdropTracking.projectId, projectId)));
    });
  }
}
