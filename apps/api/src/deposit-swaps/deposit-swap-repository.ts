import { swapCoinCatalogue, type SwapCoin } from '@defigents/core';
import {
  chooseSwapFee,
  chooseSwapProvider,
  recordAudit,
  savedSwapCoins,
  schema,
  swapKeepBps,
  swapProvidersOff,
  withTenant,
  withUser,
  type Database,
  type TenantContext,
} from '@defigents/db';
import { desc, eq } from 'drizzle-orm';

const { depositSwapProgress, depositSwaps } = schema;

type SavedSwap = typeof depositSwaps.$inferSelect;
/** A swap as it was opened, and where it stands. */
export interface DepositSwapRow {
  readonly swap: SavedSwap;
  readonly progress: typeof depositSwapProgress.$inferSelect;
}
export type NewDepositSwap = Omit<SavedSwap, 'id' | 'tenantId' | 'appFeeBps' | 'createdBy' | 'createdAt'>;

/** How many the page lists. */
const RECENT = 20;

/** The swaps opened with a deposit address (ADR 0056). The database lets nobody change one once written. */
export class DepositSwapRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Every coin the page knows, the ones people look for first; some may no longer be offered. */
  async coins(): Promise<readonly SwapCoin[]> {
    return swapCoinCatalogue(await savedSwapCoins(this.#db));
  }

  recent(ctx: TenantContext): Promise<DepositSwapRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ swap: depositSwaps, progress: depositSwapProgress })
        .from(depositSwaps)
        .innerJoin(depositSwapProgress, eq(depositSwapProgress.swapId, depositSwaps.id))
        .orderBy(desc(depositSwaps.createdAt))
        .limit(RECENT),
    );
  }

  /**
   * Written with its line in the audit log, and with the row the worker follows it by: an address is shown only
   * from what was saved here.
   */
  add(ctx: TenantContext, swap: NewDepositSwap): Promise<DepositSwapRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .insert(depositSwaps)
        .values({ ...swap, tenantId: ctx.tenantId, createdBy: ctx.userId ?? null })
        .returning();
      if (!row) throw new Error('deposit swap insert returned no row');
      const [progress] = await tx
        .insert(depositSwapProgress)
        .values({ swapId: row.id, tenantId: ctx.tenantId })
        .returning();
      if (!progress) throw new Error('deposit swap progress insert returned no row');
      const { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference } = row;
      await recordAudit(tx, ctx, {
        action: 'deposit_swap.opened',
        target: row.id,
        data: { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference },
      });
      return { swap: row, progress };
    });
  }

  /** What stays with us of a swap, in basis points. */
  keepBps(): Promise<number> {
    return swapKeepBps(this.#db);
  }

  /** False when the user is not the platform's own account: the database checks it again. */
  chooseKeepBps(userId: string, keepBps: number): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => chooseSwapFee(tx, keepBps));
  }

  /** The providers the operator turned off. */
  providersOff(): Promise<string[]> {
    return swapProvidersOff(this.#db);
  }

  /** False when the user is not the platform's own account: the database checks it again. */
  chooseProvider(userId: string, provider: string, enabled: boolean): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => chooseSwapProvider(tx, provider, enabled));
  }
}
