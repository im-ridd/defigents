import {
  databaseError,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
  type Transaction,
} from '@defigents/db';
import { and, asc, eq, lt } from 'drizzle-orm';
import { WalletExistsError } from '../errors.ts';
import type { SignerAddresses } from './signer-client.ts';

const { agentsActivations, managedWallets } = schema;
const UNIQUE_VIOLATION = '23505';

export type ManagedWalletRow = typeof managedWallets.$inferSelect;
export type ActivationRow = typeof agentsActivations.$inferSelect;

export interface NewManagedWallet {
  id: string;
  name: string;
  goal: string;
  origin: 'created' | 'imported';
}

export interface WalletChanges {
  name?: string | undefined;
  goal?: string | undefined;
}

async function audit(tx: Transaction, ctx: TenantContext, events: readonly AuditEvent[]): Promise<void> {
  for (const event of events) await recordAudit(tx, ctx, event);
}

/**
 * Managed wallets and the Agents activation (ADR 0039, 0040): public data only, always through
 * `withTenant`. The keys live in `managed_keys`, out of this role's reach; deleting a wallet deletes
 * its key through the foreign key. Every change writes its audit event in the same transaction.
 */
export class AgentsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async activation(ctx: TenantContext): Promise<ActivationRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, (tx) => tx.select().from(agentsActivations));
    return row;
  }

  async activate(ctx: TenantContext, noticeVersion: number): Promise<ActivationRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .insert(agentsActivations)
        .values({ tenantId: ctx.tenantId, noticeVersion, activatedBy: ctx.userId ?? null })
        .onConflictDoUpdate({
          target: agentsActivations.tenantId,
          set: { noticeVersion, activatedBy: ctx.userId ?? null, activatedAt: new Date() },
        })
        .returning();
      if (!row) throw new Error('agents activation returned no row');
      await audit(tx, ctx, [{ action: 'agents.enabled', data: { noticeVersion } }]);
      return row;
    });
  }

  /** Lists the wallets, first discarding the pending ones created before `expiredBefore`. */
  wallets(ctx: TenantContext, expiredBefore: Date): Promise<ManagedWalletRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const expired = await tx
        .delete(managedWallets)
        .where(and(eq(managedWallets.state, 'pending'), lt(managedWallets.createdAt, expiredBefore)))
        .returning({ id: managedWallets.id });
      await audit(
        tx,
        ctx,
        expired.map((w) => ({ action: 'managed_wallet.discarded', target: w.id, data: { reason: 'expired' } })),
      );
      return tx.select().from(managedWallets).orderBy(asc(managedWallets.createdAt));
    });
  }

  async wallet(ctx: TenantContext, walletId: string): Promise<ManagedWalletRow | undefined> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx.select().from(managedWallets).where(eq(managedWallets.id, walletId)),
    );
    return row;
  }

  /** The row the signer's key hangs on: it must exist (committed) before the signer stores the key. */
  async insertPending(ctx: TenantContext, wallet: NewManagedWallet): Promise<ManagedWalletRow> {
    const [row] = await withTenant(this.#db, ctx, (tx) =>
      tx
        .insert(managedWallets)
        .values({ ...wallet, tenantId: ctx.tenantId, state: 'pending', createdBy: ctx.userId ?? null })
        .returning(),
    );
    if (!row) throw new Error('managed wallet insert returned no row');
    return row;
  }

  /**
   * Stores the addresses the signer derived; `confirmedAt` also makes the wallet active (imports).
   * The same address twice in a workspace is a `WalletExistsError`.
   */
  async setAddresses(
    ctx: TenantContext,
    walletId: string,
    addresses: SignerAddresses,
    confirmedAt: Date | undefined,
    events: readonly AuditEvent[],
  ): Promise<ManagedWalletRow> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
        const [row] = await tx
          .update(managedWallets)
          .set({
            evmAddress: addresses.evm ?? null,
            solanaAddress: addresses.solana ?? null,
            ...(confirmedAt ? { state: 'active', confirmedAt } : {}),
            updatedAt: new Date(),
          })
          .where(eq(managedWallets.id, walletId))
          .returning();
        if (!row) throw new Error('managed wallet vanished before its addresses were stored');
        await audit(tx, ctx, events);
        return row;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) {
        throw new WalletExistsError('This wallet is already among the managed wallets of this workspace');
      }
      throw error;
    }
  }

  /** Pending → active; undefined when the wallet is no longer pending. */
  async confirm(
    ctx: TenantContext,
    walletId: string,
    at: Date,
    events: readonly AuditEvent[],
  ): Promise<ManagedWalletRow | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(managedWallets)
        .set({ state: 'active', confirmedAt: at, updatedAt: at })
        .where(and(eq(managedWallets.id, walletId), eq(managedWallets.state, 'pending')))
        .returning();
      if (row) await audit(tx, ctx, events);
      return row;
    });
  }

  /** Deletes the wallet and, through the foreign key, its key. False when it was already gone. */
  async remove(ctx: TenantContext, walletId: string, events: readonly AuditEvent[]): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const removed = await tx
        .delete(managedWallets)
        .where(eq(managedWallets.id, walletId))
        .returning({ id: managedWallets.id });
      if (removed.length > 0) await audit(tx, ctx, events);
      return removed.length > 0;
    });
  }

  async markExported(ctx: TenantContext, walletId: string, at: Date, events: readonly AuditEvent[]): Promise<void> {
    await withTenant(this.#db, ctx, async (tx) => {
      await tx.update(managedWallets).set({ lastExportedAt: at, updatedAt: at }).where(eq(managedWallets.id, walletId));
      await audit(tx, ctx, events);
    });
  }

  async update(
    ctx: TenantContext,
    walletId: string,
    changes: WalletChanges,
    at: Date,
    events: readonly AuditEvent[],
  ): Promise<ManagedWalletRow | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(managedWallets)
        .set({
          ...(changes.name === undefined ? {} : { name: changes.name }),
          ...(changes.goal === undefined ? {} : { goal: changes.goal }),
          updatedAt: at,
        })
        .where(eq(managedWallets.id, walletId))
        .returning();
      if (row) await audit(tx, ctx, events);
      return row;
    });
  }

  /** Platform events (the signer) go into the audit of every workspace the operator owns. */
  async auditPlatform(userId: string, tenantIds: readonly string[], event: AuditEvent): Promise<void> {
    for (const tenantId of tenantIds) {
      await withTenant(this.#db, { tenantId, userId }, (tx) => recordAudit(tx, { tenantId, userId }, event));
    }
  }
}
