import type { ChainId } from '@defigents/core';
import { schema, withTenant, type Database } from '@defigents/db';
import { and, eq } from 'drizzle-orm';
import type { OperationRef, OperationStore, SentOperation } from './jobs/transfer-jobs.ts';

const { agentOperations } = schema;

/** The operations of managed wallets the worker follows on-chain (Agents 2), through `withTenant`. */
export class PostgresOperationStore implements OperationStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async sent(ref: OperationRef): Promise<SentOperation | undefined> {
    const [row] = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({ chainId: agentOperations.chainId, txHash: agentOperations.txHash, sentAt: agentOperations.sentAt })
        .from(agentOperations)
        .where(and(eq(agentOperations.id, ref.operationId), eq(agentOperations.status, 'sent'))),
    );
    if (!row?.txHash || !row.sentAt) return undefined;
    return { chainId: row.chainId as ChainId, txHash: row.txHash, sentAt: row.sentAt };
  }

  async finish(ref: OperationRef, status: 'confirmed' | 'failed' | 'dropped'): Promise<void> {
    const now = new Date();
    await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .update(agentOperations)
        .set({
          status,
          finishedAt: now,
          updatedAt: now,
          ...(status === 'confirmed' ? {} : { error: FINAL_ERRORS[status] }),
        })
        .where(and(eq(agentOperations.id, ref.operationId), eq(agentOperations.status, 'sent'))),
    );
  }
}

const FINAL_ERRORS = {
  failed: 'The transaction failed on-chain; its network fee was spent',
  dropped: 'The network never included the transaction; nothing was spent',
} as const;
