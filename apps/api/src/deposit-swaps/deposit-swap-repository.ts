import { recordAudit, schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { desc } from 'drizzle-orm';

const { depositSwaps } = schema;

export type DepositSwapRow = typeof depositSwaps.$inferSelect;
export type NewDepositSwap = Omit<DepositSwapRow, 'id' | 'tenantId' | 'appFeeBps' | 'createdBy' | 'createdAt'>;

/** How many the page lists. */
const RECENT = 20;

/** The swaps opened with a deposit address (ADR 0056). The database lets nobody change one once written. */
export class DepositSwapRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  recent(ctx: TenantContext): Promise<DepositSwapRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx.select().from(depositSwaps).orderBy(desc(depositSwaps.createdAt)).limit(RECENT),
    );
  }

  /** Written with its line in the audit log: an address is shown only from what was saved here. */
  add(ctx: TenantContext, swap: NewDepositSwap): Promise<DepositSwapRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .insert(depositSwaps)
        .values({ ...swap, tenantId: ctx.tenantId, createdBy: ctx.userId ?? null })
        .returning();
      if (!row) throw new Error('deposit swap insert returned no row');
      const { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference } = row;
      await recordAudit(tx, ctx, {
        action: 'deposit_swap.opened',
        target: row.id,
        data: { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference },
      });
      return row;
    });
  }
}
