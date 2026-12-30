import { swapCoinCatalogue, type SwapCoin } from '@defigents/core';
import {
  chooseSwapFee,
  chooseSwapFeeWallet,
  chooseSwapProvider,
  readSwapFeeWallets,
  recordAudit,
  savedSwapCoins,
  schema,
  swapKeepBps,
  swapKeptTotals,
  swapProvidersOff,
  withTenant,
  withUser,
  type Database,
  type SwapFeeWallets,
  type SwapKeptTotal,
  type TenantContext,
} from '@defigents/db';
import { desc, eq } from 'drizzle-orm';

const { depositSwapProgress, depositSwapRuns, depositSwaps } = schema;

type SavedSwap = typeof depositSwaps.$inferSelect;
/** A swap as it was opened, and where it stands. */
export interface DepositSwapRow {
  readonly swap: SavedSwap;
  readonly progress: typeof depositSwapProgress.$inferSelect;
  /** When the engine looks at a swap of ours again; null for one of a service, and once there is nothing to do. */
  readonly nextStepAt: Date | null;
}
export type NewDepositSwap = Omit<SavedSwap, 'id' | 'tenantId' | 'appFeeBps' | 'createdBy' | 'createdAt'>;

/** A swap through an address of ours, whose id is also that of the signer's ticket (ADR 0063). */
export interface NewOwnSwap {
  readonly id: string;
  readonly expiresAt: Date;
  readonly watchUntil: Date;
  /** What stays out of the swap for us, in base units of the coin sent, and where it goes; null for nothing. */
  readonly keeps: { readonly gas: string; readonly fee: string; readonly to: string } | null;
}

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
        .select({ swap: depositSwaps, progress: depositSwapProgress, nextStepAt: depositSwapRuns.nextStepAt })
        .from(depositSwaps)
        .innerJoin(depositSwapProgress, eq(depositSwapProgress.swapId, depositSwaps.id))
        .leftJoin(depositSwapRuns, eq(depositSwapRuns.swapId, depositSwaps.id))
        .orderBy(desc(depositSwaps.createdAt))
        .limit(RECENT),
    );
  }

  /**
   * Written with its line in the audit log, and with the row it is followed by: the worker follows the ones of a
   * service, the engine carries on ours. An address is shown only from what was saved here.
   */
  add(ctx: TenantContext, swap: NewDepositSwap, own?: NewOwnSwap): Promise<DepositSwapRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .insert(depositSwaps)
        .values({ ...swap, ...(own && { id: own.id }), tenantId: ctx.tenantId, createdBy: ctx.userId ?? null })
        .returning();
      if (!row) throw new Error('deposit swap insert returned no row');
      const [progress] = await tx
        .insert(depositSwapProgress)
        .values({ swapId: row.id, tenantId: ctx.tenantId, ...(own && { nextLookAt: null }) })
        .returning();
      if (!progress) throw new Error('deposit swap progress insert returned no row');
      const [run] =
        own === undefined
          ? []
          : await tx
              .insert(depositSwapRuns)
              .values({
                swapId: row.id,
                tenantId: ctx.tenantId,
                expiresAt: own.expiresAt,
                watchUntil: own.watchUntil,
                ...(own.keeps && { gasKept: own.keeps.gas, feeKept: own.keeps.fee, keptTo: own.keeps.to }),
              })
              .returning();
      const { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference } = row;
      await recordAudit(tx, ctx, {
        action: 'deposit_swap.opened',
        target: row.id,
        data: { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference },
      });
      return { swap: row, progress, nextStepAt: run?.nextStepAt ?? null };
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

  /** Where what stays with us arrives. */
  feeWallets(): Promise<SwapFeeWallets> {
    return readSwapFeeWallets(this.#db);
  }

  /** False when the user is not the platform's own account: the database checks it again. */
  chooseFeeWallet(userId: string, family: keyof SwapFeeWallets, address: string): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => chooseSwapFeeWallet(tx, family, address));
  }

  /** What arrived there; nothing for anybody but the platform's own account. */
  kept(userId: string): Promise<SwapKeptTotal[]> {
    return withUser(this.#db, userId, swapKeptTotals);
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
