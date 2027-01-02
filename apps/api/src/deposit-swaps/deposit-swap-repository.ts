import { swapCoinCatalogue, type SwapCoin } from '@defigents/core';
import {
  chooseSwapFee,
  chooseSwapFeeAccount,
  chooseSwapProvider,
  ownSwapLedger,
  recordAudit,
  savedSwapCoins,
  schema,
  swapFeeWallets,
  swapKeepBps,
  swapKeptTotals,
  swapProvidersOff,
  swapReferralCounts,
  withTenant,
  withUser,
  type Database,
  type OwnSwapLedgerLine,
  type SwapFeeWallets,
  type SwapKeptTotal,
  type TenantContext,
} from '@defigents/db';
import { and, count, desc, eq, gt, isNull, or } from 'drizzle-orm';

const { depositSwapProgress, depositSwapRuns, depositSwaps } = schema;

/** Enough to see how things go; older ones stay in the database. */
const LEDGER_SWAPS = 100;

type SavedSwap = typeof depositSwaps.$inferSelect;
/** A swap as it was opened, and where it stands. */
export interface DepositSwapRow {
  readonly swap: SavedSwap;
  readonly progress: typeof depositSwapProgress.$inferSelect;
  /** When the engine looks at a swap of ours again; null for one of a service, and once there is nothing to do. */
  readonly nextStepAt: Date | null;
  /** Its deposit comes from the wallet that pays our gas, not from the user (plan S-3e-2b). */
  readonly fromGasWallet: boolean;
}
export type NewDepositSwap = Omit<SavedSwap, 'id' | 'tenantId' | 'createdBy' | 'createdAt'>;

/** A swap through an address of ours, whose id is also that of the signer's ticket (ADR 0063). */
export interface NewOwnSwap {
  readonly id: string;
  readonly expiresAt: Date;
  readonly watchUntil: Date;
  /** What stays out of the swap for us, in base units of the coin sent; null for nothing. */
  readonly keeps: {
    readonly gas: string;
    readonly fee: string;
    /** The gas wallet. */
    readonly to: string;
    /** Where the fee goes instead, on its own; null when it leaves with the gas. */
    readonly feeTo: string | null;
  } | null;
  /** The engine sends the deposit itself, from the gas wallet. */
  readonly fromGasWallet: boolean;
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

  async recent(ctx: TenantContext): Promise<DepositSwapRow[]> {
    const rows = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select({
          swap: depositSwaps,
          progress: depositSwapProgress,
          nextStepAt: depositSwapRuns.nextStepAt,
          fromGasWallet: depositSwapRuns.fromGasWallet,
        })
        .from(depositSwaps)
        .innerJoin(depositSwapProgress, eq(depositSwapProgress.swapId, depositSwaps.id))
        .leftJoin(depositSwapRuns, eq(depositSwapRuns.swapId, depositSwaps.id))
        .orderBy(desc(depositSwaps.createdAt))
        .limit(RECENT),
    );
    // A swap of a service has no row there.
    return rows.map((row) => ({ ...row, fromGasWallet: row.fromGasWallet ?? false }));
  }

  /** How many swaps were opened after `since` whose deposit never came; the gas wallet's own are not counted. */
  async unusedSince(ctx: TenantContext, since: Date): Promise<number> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ unused: count() })
        .from(depositSwaps)
        .innerJoin(depositSwapProgress, eq(depositSwapProgress.swapId, depositSwaps.id))
        .leftJoin(depositSwapRuns, eq(depositSwapRuns.swapId, depositSwaps.id))
        .where(
          and(
            gt(depositSwaps.createdAt, since),
            isNull(depositSwapProgress.seenAt),
            or(isNull(depositSwapRuns.fromGasWallet), eq(depositSwapRuns.fromGasWallet, false)),
          ),
        ),
    );
    return row?.unused ?? 0;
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
                fromGasWallet: own.fromGasWallet,
                ...(own.keeps && {
                  gasKept: own.keeps.gas,
                  feeKept: own.keeps.fee,
                  keptTo: own.keeps.to,
                  feeTo: own.keeps.feeTo,
                }),
              })
              .returning();
      const { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference } = row;
      await recordAudit(tx, ctx, {
        action: 'deposit_swap.opened',
        target: row.id,
        data: { provider, sellAsset, buyAsset, sellAmount, recipient, refundTo, depositAddress, reference },
      });
      return { swap: row, progress, nextStepAt: run?.nextStepAt ?? null, fromGasWallet: run?.fromGasWallet ?? false };
    });
  }

  /** The code to write on a swap this user opens now: null when there is none, or its link does not count. */
  async referral(userId: string, code: string | undefined): Promise<string | null> {
    if (code === undefined) return null;
    return (await withUser(this.#db, userId, (tx) => swapReferralCounts(tx, code))) ? code : null;
  }

  /** What stays with us of a swap, in basis points. */
  keepBps(): Promise<number> {
    return swapKeepBps(this.#db);
  }

  /** False when the user is not the platform's own account: the database checks it again. */
  chooseKeepBps(userId: string, keepBps: number): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => chooseSwapFee(tx, keepBps));
  }

  /** The operator's wallets it goes to; none of them until the operator chose. */
  feeWallets(): Promise<SwapFeeWallets> {
    return swapFeeWallets(this.#db);
  }

  /** False when the user is not the platform's own account: the database checks it again. */
  chooseFeeAccount(userId: string, address: string): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => chooseSwapFeeAccount(tx, address));
  }

  /** What came back of the gas we put forward, and our fee; nothing for anybody but the platform's own account. */
  kept(userId: string): Promise<SwapKeptTotal[]> {
    return withUser(this.#db, userId, swapKeptTotals);
  }

  /** The last swaps through our addresses, with every transaction; nothing for anybody but the platform's own account. */
  ledger(userId: string): Promise<OwnSwapLedgerLine[]> {
    return withUser(this.#db, userId, (tx) => ownSwapLedger(tx, LEDGER_SWAPS));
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
