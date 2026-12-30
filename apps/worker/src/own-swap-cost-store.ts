import { parseAssetId, type AssetId, type OwnSwapPurpose, type OwnTransactionStatus } from '@defigents/core';
import { ownSwapCostsDue, schema, withTenant, type Database, type OwnSwapCostRef } from '@defigents/db';
import { eq } from 'drizzle-orm';
import type { EndedOwnTransaction, OwnSwapCostStore, OwnTransactionCost } from './jobs/own-swap-costs.ts';

const { depositSwaps, depositSwapTransactions: sent } = schema;

/** The transactions of our own swaps whose cost is to be written down, each inside its workspace. */
export class PostgresOwnSwapCostStore implements OwnSwapCostStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  due(limit: number): Promise<readonly OwnSwapCostRef[]> {
    return ownSwapCostsDue(this.#db, limit);
  }

  async read({ tenantId, transactionId }: OwnSwapCostRef): Promise<EndedOwnTransaction | undefined> {
    const { purpose, status, amount, hash } = sent;
    const [row] = await withTenant(this.#db, { tenantId }, (tx) =>
      tx
        .select({ purpose, status, amount, hash, sell: depositSwaps.sellAsset })
        .from(sent)
        .innerJoin(depositSwaps, eq(depositSwaps.id, sent.swapId))
        .where(eq(sent.id, transactionId)),
    );
    if (row === undefined) return undefined;
    const sell = row.sell as AssetId;
    return {
      chain: parseAssetId(sell).chainId,
      sell,
      purpose: row.purpose as OwnSwapPurpose,
      status: row.status as OwnTransactionStatus,
      amount: BigInt(row.amount),
      hash: row.hash,
    };
  }

  async save({ tenantId, transactionId }: OwnSwapCostRef, cost: OwnTransactionCost): Promise<void> {
    const { paid, paidUsd, amountUsd } = cost;
    await withTenant(this.#db, { tenantId }, (tx) =>
      tx.update(sent).set({ paid: paid.toString(), paidUsd, amountUsd }).where(eq(sent.id, transactionId)),
    );
  }
}
