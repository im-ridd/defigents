import {
  databaseError,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
} from '@defigents/db';
import { and, desc, eq, isNotNull, lt, lte, ne, sql } from 'drizzle-orm';
import { TransferInProgressError } from '../errors.ts';

const { agentOperations, managedWallets, withdrawalAddresses } = schema;
const UNIQUE_VIOLATION = '23505';
const LIST_LIMIT = 200;

export type OperationRow = typeof agentOperations.$inferSelect;

export interface NewTransfer {
  walletId: string;
  /** `transfer` unless set. */
  kind?: 'transfer' | 'venue-deposit' | 'venue-withdraw';
  chainId: string;
  assetId: string;
  /** The venue it goes to or comes from; none for a transfer. */
  venue?: string;
  destination: string;
}

/**
 * The operations of managed wallets (Agents 2, "Latest movements"), through `withTenant`. A transfer holds
 * its wallet while `preparing`; its hash is stored before it is broadcast, so an interrupted request
 * can still be followed. The database lets this role change states only, never what was asked.
 */
export class OperationsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(ctx: TenantContext): Promise<OperationRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx.select().from(agentOperations).orderBy(desc(agentOperations.createdAt)).limit(LIST_LIMIT),
    );
  }

  /**
   * Transfers of a wallet left `preparing` by a request that died before `before`: with a hash they
   * may have gone out, so they become `sent` (returned, to be followed); without, `failed`.
   */
  recoverStale(ctx: TenantContext, walletId: string, before: Date): Promise<OperationRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const stale = and(
        eq(agentOperations.walletId, walletId),
        eq(agentOperations.status, 'preparing'),
        lt(agentOperations.createdAt, before),
      );
      await tx
        .update(agentOperations)
        .set({
          status: 'failed',
          error: 'Interrupted before it was sent',
          finishedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(and(stale, sql`${agentOperations.txHash} IS NULL`));
      return tx
        .update(agentOperations)
        .set({ status: 'sent', sentAt: sql`now()`, updatedAt: sql`now()` })
        .where(and(stale, isNotNull(agentOperations.txHash)))
        .returning();
    });
  }

  /** A second transfer of the same wallet while one is prepared is a `TransferInProgressError`. */
  async start(ctx: TenantContext, transfer: NewTransfer): Promise<OperationRow> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
        const [row] = await tx
          .insert(agentOperations)
          .values({ ...transfer, tenantId: ctx.tenantId, createdBy: ctx.userId ?? null })
          .returning();
        if (!row) throw new Error('operation insert returned no row');
        return row;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new TransferInProgressError();
      throw error;
    }
  }

  /** The amount and fee once known, and the hash before the transaction is broadcast. */
  async prepared(
    ctx: TenantContext,
    id: string,
    changes: { amount: bigint; fee: bigint; txHash?: string },
  ): Promise<void> {
    await withTenant(this.#db, ctx, (tx) =>
      tx
        .update(agentOperations)
        .set({
          amount: changes.amount.toString(),
          fee: changes.fee.toString(),
          ...(changes.txHash === undefined ? {} : { txHash: changes.txHash }),
          updatedAt: sql`now()`,
        })
        .where(eq(agentOperations.id, id)),
    );
  }

  /** Broadcast (or possibly broadcast): from now on the worker follows it. */
  sent(ctx: TenantContext, id: string, event: AuditEvent): Promise<OperationRow> {
    return this.#finishStep(ctx, id, { status: 'sent', sentAt: new Date() }, event);
  }

  /**
   * A venue's withdrawal (Agents 3-5) once posted: `confirmed` when the venue accepted it (its bridge
   * pays it out on-chain), `sent` when it gave no answer in time and may have.
   */
  venueWithdrawal(
    ctx: TenantContext,
    id: string,
    outcome: { status: 'confirmed' | 'sent'; amount: bigint },
    event: AuditEvent,
  ): Promise<OperationRow> {
    const now = new Date();
    return this.#finishStep(
      ctx,
      id,
      {
        status: outcome.status,
        amount: outcome.amount.toString(),
        sentAt: now,
        ...(outcome.status === 'confirmed' ? { finishedAt: now } : {}),
      },
      event,
    );
  }

  /** Refused or interrupted before anything went out: nothing was spent. */
  failed(ctx: TenantContext, id: string, error: string, event: AuditEvent): Promise<OperationRow> {
    return this.#finishStep(ctx, id, { status: 'failed', error: error.slice(0, 300), finishedAt: new Date() }, event);
  }

  #finishStep(
    ctx: TenantContext,
    id: string,
    changes: Partial<typeof agentOperations.$inferInsert>,
    event: AuditEvent,
  ): Promise<OperationRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .update(agentOperations)
        .set({ ...changes, updatedAt: sql`now()` })
        .where(and(eq(agentOperations.id, id), eq(agentOperations.status, 'preparing')))
        .returning();
      if (!row) throw new Error('operation is no longer being prepared');
      await recordAudit(tx, ctx, { ...event, target: row.id });
      return row;
    });
  }

  /**
   * Where a wallet may send on a family (ADR 0039): the book's usable entries and the other active
   * managed wallets of the workspace. EVM addresses lowercase. The signer checks it again on its own.
   */
  allowedDestinations(ctx: TenantContext, family: 'eip155' | 'solana', walletId: string): Promise<Set<string>> {
    return withTenant(this.#db, ctx, async (tx) => {
      const book = await tx
        .select({ address: withdrawalAddresses.address })
        .from(withdrawalAddresses)
        .where(and(eq(withdrawalAddresses.family, family), lte(withdrawalAddresses.activeFrom, sql`now()`)));
      const column = family === 'eip155' ? managedWallets.evmAddress : managedWallets.solanaAddress;
      const others = await tx
        .select({ address: column })
        .from(managedWallets)
        .where(and(eq(managedWallets.state, 'active'), ne(managedWallets.id, walletId), isNotNull(column)));
      const all = [...book.map((b) => b.address), ...others.flatMap((o) => (o.address ? [o.address] : []))];
      return new Set(family === 'eip155' ? all.map((a) => a.toLowerCase()) : all);
    });
  }
}
