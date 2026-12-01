import { schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

const Units = z.object({ assetId: z.string(), raw: z.string().regex(/^-?\d+$/), decimals: z.number().int() });
/** What the worker stores in `positions.data` (apps/worker postgres-store). */
export const PositionDataSchema = z.object({
  lines: z.array(Units.extend({ role: z.enum(['staked', 'delegated-out', 'delegated-in', 'unclaimed', 'unstaking']) })),
  entries: z.array(Units.extend({ name: z.string() })),
  next: Units.extend({ at: z.string() }).nullable(),
});
export type PositionData = z.infer<typeof PositionDataSchema>;

export interface PositionRow {
  readonly walletId: string;
  readonly chainId: string;
  readonly key: string;
  readonly kind: string;
  readonly protocol: string;
  readonly label: string;
  readonly data: PositionData;
  readonly updatedAt: Date;
}

/** Positions of the workspace (Fase 3), under RLS. Rows whose data no longer parses are skipped. */
export class PositionsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(ctx: TenantContext, walletId?: string): Promise<PositionRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const query = tx.select().from(schema.positions);
      const rows = walletId === undefined ? await query : await query.where(eq(schema.positions.walletId, walletId));
      return rows.flatMap((r) => {
        const data = PositionDataSchema.safeParse(r.data);
        if (!data.success) return [];
        const { walletId: wallet, chainId, key, kind, protocol, label, updatedAt } = r;
        return [{ walletId: wallet, chainId, key, kind, protocol, label, data: data.data, updatedAt }];
      });
    });
  }
}
