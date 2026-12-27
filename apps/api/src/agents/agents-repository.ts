import {
  databaseError,
  raiseAlert,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
  type Transaction,
} from '@defigents/db';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import { WalletExistsError } from '../errors.ts';
import { refuseWalletWithBots } from './live-bot-rules.ts';
import type { SignerAddresses } from './signer-client.ts';

const { agentsActivations, archAccounts, managedWallets, tenants, wallets } = schema;
const UNIQUE_VIOLATION = '23505';

/** Repeated clicks within this time are told once. */
const PAUSE_ALERT_COOLDOWN_SECONDS = 60;

/** Tells the workspace's members on Telegram (ADR 0043), in the transaction of the change. */
async function pauseAlert(
  tx: Transaction,
  ctx: TenantContext,
  paused: boolean,
  wallet: { id: string; name: string } | null,
): Promise<void> {
  const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, ctx.tenantId));
  await raiseAlert(
    tx,
    {
      kind: 'agents.pause.changed',
      data: { paused, workspace: tenant?.name ?? '', wallet: wallet?.name ?? null, channel: 'app' },
    },
    {
      // The key is per recipient: the workspace and the wallet keep two pauses apart.
      dedupKey: `pause:${ctx.tenantId}:${wallet?.id ?? 'all'}:${String(paused)}`,
      cooldownSeconds: PAUSE_ALERT_COOLDOWN_SECONDS,
    },
  );
}

export type ManagedWalletRow = typeof managedWallets.$inferSelect;
/** With its account on Arch, which is not one of its addresses (ADR 0060); null until enabled there. */
export type WalletWithAccounts = ManagedWalletRow & { readonly archAddress: string | null };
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

/** A managed wallet just made active, and the read wallets now carrying its balances. */
export interface ActivatedWallet {
  row: ManagedWalletRow;
  walletIds: string[];
}

/**
 * The read wallets of an active managed wallet (ADR 0039, 1b): one per family, read by the worker
 * like any other. An address the workspace already follows read-only joins it with its history
 * (`wallet.adopted`) instead of being added twice.
 */
async function linkReadWallets(tx: Transaction, ctx: TenantContext, row: ManagedWalletRow): Promise<string[]> {
  const addresses = [
    ...(row.evmAddress ? [{ namespace: 'eip155', address: row.evmAddress.toLowerCase() }] : []),
    ...(row.solanaAddress ? [{ namespace: 'solana', address: row.solanaAddress }] : []),
  ];
  const ids: string[] = [];
  for (const { namespace, address } of addresses) {
    const [linked] = await tx
      .insert(wallets)
      .values({
        tenantId: ctx.tenantId,
        namespace,
        address,
        label: row.name,
        kind: 'execution',
        managedWalletId: row.id,
      })
      .onConflictDoUpdate({
        target: [wallets.tenantId, wallets.namespace, wallets.address],
        set: { kind: 'execution', managedWalletId: row.id },
      })
      // xmax is 0 only for a row this statement inserted: otherwise an existing wallet was adopted.
      .returning({ id: wallets.id, inserted: sql<boolean>`(xmax = 0)` });
    if (!linked) throw new Error('read wallet of a managed wallet not stored');
    ids.push(linked.id);
    if (!linked.inserted) {
      await recordAudit(tx, ctx, { action: 'wallet.adopted', target: linked.id, data: { managedWalletId: row.id } });
    }
  }
  return ids;
}

const withAccounts = (tx: Transaction) =>
  tx
    .select({ row: managedWallets, archAddress: archAccounts.address })
    .from(managedWallets)
    .leftJoin(archAccounts, eq(archAccounts.walletId, managedWallets.id));

const joined = (found: { row: ManagedWalletRow; archAddress: string | null }): WalletWithAccounts => ({
  ...found.row,
  archAddress: found.archAddress,
});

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
  wallets(ctx: TenantContext, expiredBefore: Date): Promise<WalletWithAccounts[]> {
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
      const found = await withAccounts(tx).orderBy(asc(managedWallets.createdAt));
      return found.map(joined);
    });
  }

  async wallet(ctx: TenantContext, walletId: string): Promise<WalletWithAccounts | undefined> {
    const [found] = await withTenant(this.#db, ctx, (tx) => withAccounts(tx).where(eq(managedWallets.id, walletId)));
    return found && joined(found);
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
   * Stores the addresses the signer derived; `confirmedAt` also makes the wallet active (imports),
   * with its read wallets. The same address twice in a workspace is a `WalletExistsError`.
   */
  async setAddresses(
    ctx: TenantContext,
    walletId: string,
    addresses: SignerAddresses,
    confirmedAt: Date | undefined,
    events: readonly AuditEvent[],
  ): Promise<ActivatedWallet> {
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
        return { row, walletIds: confirmedAt ? await linkReadWallets(tx, ctx, row) : [] };
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) {
        throw new WalletExistsError('This wallet is already among the managed wallets of this workspace');
      }
      throw error;
    }
  }

  /** Pending → active, with its read wallets; undefined when the wallet is no longer pending. */
  async confirm(
    ctx: TenantContext,
    walletId: string,
    at: Date,
    events: readonly AuditEvent[],
  ): Promise<ActivatedWallet | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(managedWallets)
        .set({ state: 'active', confirmedAt: at, updatedAt: at })
        .where(and(eq(managedWallets.id, walletId), eq(managedWallets.state, 'pending')))
        .returning();
      if (!row) return undefined;
      await audit(tx, ctx, events);
      return { row, walletIds: await linkReadWallets(tx, ctx, row) };
    });
  }

  /**
   * Deletes the wallet and, through the foreign key, its key. Its read wallets go back to read-only
   * with their history (`wallet.released`): funds left there stay in sight. False when already gone;
   * a `BotActiveError` while bots run on it.
   */
  async remove(ctx: TenantContext, walletId: string, events: readonly AuditEvent[]): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      await refuseWalletWithBots(tx, walletId);
      const released = await tx
        .update(wallets)
        .set({ kind: 'read-only', managedWalletId: null })
        .where(eq(wallets.managedWalletId, walletId))
        .returning({ id: wallets.id });
      const removed = await tx
        .delete(managedWallets)
        .where(eq(managedWallets.id, walletId))
        .returning({ id: managedWallets.id });
      if (removed.length === 0) return false;
      await audit(tx, ctx, [
        ...events,
        ...released.map((w) => ({ action: 'wallet.released', target: w.id, data: { managedWalletId: walletId } })),
      ]);
      return true;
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
      if (!row) return undefined;
      // Its read wallets carry its name everywhere they are listed.
      if (changes.name !== undefined) {
        await tx.update(wallets).set({ label: changes.name }).where(eq(wallets.managedWalletId, walletId));
      }
      await audit(tx, ctx, events);
      return row;
    });
  }

  async setWalletPaused(
    ctx: TenantContext,
    walletId: string,
    pausedAt: Date | null,
    at: Date,
    events: readonly AuditEvent[],
  ): Promise<ManagedWalletRow | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(managedWallets)
        .set({ pausedAt, updatedAt: at })
        .where(eq(managedWallets.id, walletId))
        .returning();
      if (row) {
        await audit(tx, ctx, events);
        await pauseAlert(tx, ctx, pausedAt !== null, { id: row.id, name: row.name });
      }
      return row;
    });
  }

  /** "Pause all" of the workspace; Agents must be on (the activation row exists). */
  async setWorkspacePaused(ctx: TenantContext, pausedAt: Date | null, events: readonly AuditEvent[]): Promise<void> {
    await withTenant(this.#db, ctx, async (tx) => {
      const [before] = await tx
        .select({ pausedAt: agentsActivations.pausedAt })
        .from(agentsActivations)
        .where(eq(agentsActivations.tenantId, ctx.tenantId));
      await tx.update(agentsActivations).set({ pausedAt }).where(eq(agentsActivations.tenantId, ctx.tenantId));
      await audit(tx, ctx, events);
      // Only a change is told: "Pause all" on a paused workspace is not news.
      if (before !== undefined && (before.pausedAt === null) !== (pausedAt === null)) {
        await pauseAlert(tx, ctx, pausedAt !== null, null);
      }
    });
  }

  /** Platform events (the signer) go into the audit of every workspace the operator owns. */
  /** One event of the workspace's Agents, outside any other change. */
  async audit(ctx: TenantContext, event: AuditEvent): Promise<void> {
    await withTenant(this.#db, ctx, (tx) => recordAudit(tx, ctx, event));
  }

  async auditPlatform(userId: string, tenantIds: readonly string[], event: AuditEvent): Promise<void> {
    for (const tenantId of tenantIds) {
      await withTenant(this.#db, { tenantId, userId }, (tx) => recordAudit(tx, { tenantId, userId }, event));
    }
  }
}
