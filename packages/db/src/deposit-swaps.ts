import { DEFAULT_SWAP_KEEP_BPS } from '@defigents/core';
import { desc, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { swapFeeChoices } from './schema/index.ts';

/** Swaps with a deposit address (ADR 0056): which ones to ask about, and what we keep of each. */
type Executor = Database | Transaction;

export interface DepositSwapRef {
  readonly tenantId: string;
  readonly swapId: string;
}

/** The swaps of every workspace whose service is to be asked now, the longest waiting first. */
export async function depositSwapsDue(db: Executor, limit: number): Promise<DepositSwapRef[]> {
  const result = await db.execute<{ tenant_id: string; swap_id: string }>(
    sql`SELECT tenant_id, swap_id FROM app.deposit_swaps_due(${limit})`,
  );
  return result.rows.map((row) => ({ tenantId: row.tenant_id, swapId: row.swap_id }));
}

/** What stays with us, in basis points: the operator's last choice. */
export async function swapKeepBps(db: Executor): Promise<number> {
  const [last] = await db
    .select({ keepBps: swapFeeChoices.keepBps })
    .from(swapFeeChoices)
    .orderBy(desc(swapFeeChoices.id))
    .limit(1);
  return last?.keepBps ?? DEFAULT_SWAP_KEEP_BPS;
}

/** Inside `withUser`; false when the user is not the platform's own account. */
export async function chooseSwapFee(tx: Transaction, keepBps: number): Promise<boolean> {
  const result = await tx.execute<{ chosen: boolean }>(sql`SELECT app.choose_swap_fee(${keepBps}) AS chosen`);
  return result.rows[0]?.chosen ?? false;
}
