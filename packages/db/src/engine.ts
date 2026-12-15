import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';

/**
 * Leases of the engine (ADR 0042, Agents 3-6a): which engine serves which managed wallet. Through the
 * definer functions of the scheduler role only, which give ids and nothing else.
 */
type Executor = Database | Transaction;

export interface LeasedWallet {
  readonly tenantId: string;
  readonly walletId: string;
}

/**
 * Takes or renews the leases of every managed wallet that can trade and is not served by another
 * engine still alive, for `ttlSeconds`; returns the wallets this engine holds now.
 */
export async function claimEngineLeases(db: Executor, holder: string, ttlSeconds: number): Promise<LeasedWallet[]> {
  const result = await db.execute<{ tenant_id: string; wallet_id: string }>(
    sql`SELECT tenant_id, wallet_id FROM app.engine_claim(${holder}, ${ttlSeconds}::integer)`,
  );
  return result.rows.map((r) => ({ tenantId: r.tenant_id, walletId: r.wallet_id }));
}

/** Gives back every lease of this engine (a clean stop): the next engine takes over at once. */
export async function releaseEngineLeases(db: Executor, holder: string): Promise<number> {
  const result = await db.execute<{ released: number }>(sql`SELECT app.engine_release(${holder}) AS released`);
  return result.rows[0]?.released ?? 0;
}
