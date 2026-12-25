import { amount, formatUnits, type ChainId, type TransferFinishedAlert } from '@defigents/core';
import { raiseAlert, schema, withTenant, type Database, type Transaction } from '@defigents/db';
import { and, eq } from 'drizzle-orm';
import type { OperationRef, OperationStore, SentOperation } from './jobs/transfer-jobs.ts';

const { agentOperations, assets, chains, managedWallets } = schema;

/** A transfer ends once: the same alert is never raised twice for it. */
const ONCE_A_WEEK = 7 * 24 * 3600;

/** The operations of managed wallets the worker follows on-chain (Agents 2), through `withTenant`. */
export class PostgresOperationStore implements OperationStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async sent(ref: OperationRef): Promise<SentOperation | undefined> {
    const [row] = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({
          kind: agentOperations.kind,
          chainId: agentOperations.chainId,
          txHash: agentOperations.txHash,
          sentAt: agentOperations.sentAt,
        })
        .from(agentOperations)
        .where(and(eq(agentOperations.id, ref.operationId), eq(agentOperations.status, 'sent'))),
    );
    if (!row?.txHash || !row.sentAt) return undefined;
    const kind = row.kind as SentOperation['kind'];
    return { kind, chainId: row.chainId as ChainId, txHash: row.txHash, sentAt: row.sentAt };
  }

  /** Records the end of a sent transfer and, in the same transaction, the alert that tells it (ADR 0043). */
  async finish(ref: OperationRef, status: 'confirmed' | 'failed' | 'dropped'): Promise<void> {
    const now = new Date();
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      const [finished] = await tx
        .update(agentOperations)
        .set({
          status,
          finishedAt: now,
          updatedAt: now,
          ...(status === 'confirmed' ? {} : { error: FINAL_ERRORS[status] }),
        })
        .where(and(eq(agentOperations.id, ref.operationId), eq(agentOperations.status, 'sent')))
        .returning({ id: agentOperations.id });
      if (finished === undefined) return;
      const alert = await transferAlert(tx, ref.operationId, status);
      if (alert !== undefined) {
        await raiseAlert(tx, alert, { dedupKey: `transfer:${ref.operationId}`, cooldownSeconds: ONCE_A_WEEK });
      }
    });
  }
}

/** The facts of a finished transfer: wallet name, amount in whole units, coin and network. */
async function transferAlert(
  tx: Transaction,
  operationId: string,
  outcome: 'confirmed' | 'failed' | 'dropped',
): Promise<TransferFinishedAlert | undefined> {
  const [row] = await tx
    .select({
      amount: agentOperations.amount,
      wallet: managedWallets.name,
      symbol: assets.symbol,
      decimals: assets.decimals,
      network: chains.name,
    })
    .from(agentOperations)
    .innerJoin(managedWallets, eq(managedWallets.id, agentOperations.walletId))
    .leftJoin(assets, eq(assets.id, agentOperations.assetId))
    .leftJoin(chains, eq(chains.id, agentOperations.chainId))
    .where(eq(agentOperations.id, operationId));
  if (row === undefined) return undefined;
  const whole =
    row.amount !== null && row.decimals !== null ? formatUnits(amount(BigInt(row.amount), row.decimals)) : 'some';
  return {
    kind: 'agents.transfer.finished',
    data: {
      outcome,
      wallet: row.wallet,
      amount: whole,
      symbol: row.symbol ?? 'tokens',
      network: row.network ?? 'its network',
    },
  };
}

const FINAL_ERRORS = {
  failed: 'The transaction failed on-chain; its network fee was spent',
  dropped: 'The network never included the transaction; nothing was spent',
} as const;
