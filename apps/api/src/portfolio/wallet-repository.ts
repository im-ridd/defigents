import type { WalletFamily } from '@defigents/api-contract';
import { databaseError, recordAudit, schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { eq, max } from 'drizzle-orm';
import { NotFoundError, WalletExistsError } from '../errors.ts';

const { balanceSnapshotRuns, walletChains, wallets } = schema;
const UNIQUE_VIOLATION = '23505';

export interface WalletRow {
  id: string;
  family: WalletFamily;
  address: string;
  label: string;
  tags: string[];
  createdAt: Date;
  chainsCheckedAt: Date | null;
  activeChains: string[];
  lastSnapshotAt: Date | null;
}

export interface NewWallet {
  family: WalletFamily;
  address: string;
  label: string;
  tags: string[];
}

const columns = {
  id: wallets.id,
  family: wallets.namespace,
  address: wallets.address,
  label: wallets.label,
  tags: wallets.tags,
  createdAt: wallets.createdAt,
  chainsCheckedAt: wallets.chainsCheckedAt,
};

type BaseRow = Omit<WalletRow, 'activeChains' | 'lastSnapshotAt' | 'family'> & { family: string };

function complete(row: BaseRow, chains: string[] = [], lastSnapshotAt: Date | null = null): WalletRow {
  return {
    ...row,
    family: row.family as WalletFamily,
    activeChains: chains.toSorted((a, b) => a.localeCompare(b)),
    lastSnapshotAt,
  };
}

/** Wallets of a workspace. Every query runs under RLS; changes are recorded in the audit log. */
export class WalletRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(ctx: TenantContext): Promise<WalletRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const rows = await tx.select(columns).from(wallets).orderBy(wallets.createdAt);
      const chains = await tx
        .select({ walletId: walletChains.walletId, chainId: walletChains.chainId })
        .from(walletChains);
      const runs = await tx
        .select({ walletId: balanceSnapshotRuns.walletId, last: max(balanceSnapshotRuns.ts) })
        .from(balanceSnapshotRuns)
        .groupBy(balanceSnapshotRuns.walletId);
      const chainsOf = Map.groupBy(chains, (c) => c.walletId);
      const lastOf = new Map(runs.map((r) => [r.walletId, r.last]));
      return rows.map((row) =>
        complete(
          row,
          (chainsOf.get(row.id) ?? []).map((c) => c.chainId),
          lastOf.get(row.id) ?? null,
        ),
      );
    });
  }

  async add(ctx: TenantContext, wallet: NewWallet): Promise<WalletRow> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
        const [row] = await tx
          .insert(wallets)
          .values({
            tenantId: ctx.tenantId,
            namespace: wallet.family,
            address: wallet.address,
            label: wallet.label,
            tags: wallet.tags,
          })
          .returning(columns);
        if (!row) throw new Error('wallet insert returned no row');
        // The address is private data: the permanent log keeps only the id and the family.
        await recordAudit(tx, ctx, { action: 'wallet.added', target: row.id, data: { family: wallet.family } });
        return complete(row);
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new WalletExistsError();
      throw error;
    }
  }

  update(
    ctx: TenantContext,
    id: string,
    patch: { label?: string | undefined; tags?: string[] | undefined },
  ): Promise<void> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(wallets)
        .set({
          ...(patch.label === undefined ? {} : { label: patch.label }),
          ...(patch.tags === undefined ? {} : { tags: patch.tags }),
        })
        .where(eq(wallets.id, id))
        .returning({ id: wallets.id });
      if (!row) throw new NotFoundError('Wallet not found');
      await recordAudit(tx, ctx, { action: 'wallet.updated', target: id, data: { fields: Object.keys(patch) } });
    });
  }

  /** Deletes the wallet and, by cascade, its history. */
  remove(ctx: TenantContext, id: string): Promise<void> {
    return withTenant(this.#db, ctx, async (tx) => {
      // An exchange account's wallet: its key goes too (Fase 8a), before the link is cleared.
      await tx.delete(schema.exchangeAccounts).where(eq(schema.exchangeAccounts.walletId, id));
      const [row] = await tx
        .delete(wallets)
        .where(eq(wallets.id, id))
        .returning({ id: wallets.id, family: wallets.namespace, label: wallets.label });
      if (!row) throw new NotFoundError('Wallet not found');
      await recordAudit(tx, ctx, {
        action: 'wallet.removed',
        target: id,
        data: { family: row.family, label: row.label },
      });
    });
  }
}
