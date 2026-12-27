import { recordAudit, schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { eq } from 'drizzle-orm';

const { archAccounts } = schema;

export type ArchAccountRow = typeof archAccounts.$inferSelect;
export type NewArchAccount = Pick<
  ArchAccountRow,
  'walletId' | 'address' | 'evmDepositAddress' | 'solanaDepositAddress'
>;

/** The managed wallets enabled on Arch (ADR 0060). The database lets nobody change a row once written. */
export class ArchRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async find(ctx: TenantContext, walletId: string): Promise<ArchAccountRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx.select().from(archAccounts).where(eq(archAccounts.walletId, walletId)),
    );
    return row;
  }

  /** Asked twice at once, the first one written stays. */
  async add(ctx: TenantContext, account: NewArchAccount): Promise<void> {
    await withTenant(this.#db, ctx, async (tx) => {
      const added = await tx
        .insert(archAccounts)
        .values({ ...account, tenantId: ctx.tenantId })
        .onConflictDoNothing()
        .returning();
      if (added.length === 0) return;
      const { walletId, ...data } = account;
      await recordAudit(tx, ctx, { action: 'agents.arch.enabled', target: walletId, data });
    });
  }
}
