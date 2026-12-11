import { withTenant, type Database, type TenantContext } from '@defigents/db';
import { sql } from 'drizzle-orm';
import { inScope, type WalletScope } from './wallet-scope.ts';

/** A transaction the wallet sent and paid a fee for. */
export interface FeeRow {
  readonly chainId: string;
  readonly chainName: string;
  readonly ts: Date;
  readonly failed: boolean;
  /** Base units of `feeAssetId`, above zero. */
  readonly fee: string;
  readonly feeAssetId: string;
}

interface Row extends Record<string, unknown> {
  chain_id: string;
  chain_name: string;
  ts: Date | string;
  status: string;
  fee: string;
  fee_asset_id: string;
}

/** The network fees of the workspace's wallets (Fase 4b), under RLS. */
export class FeeRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Every fee the wallets in view paid, oldest first. */
  fees(ctx: TenantContext, scope: WalletScope): Promise<FeeRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT t.chain_id, c.name AS chain_name, t.ts, t.status, t.fee::text AS fee, t.fee_asset_id
          FROM wallet_transactions t
          JOIN chains c ON c.id = t.chain_id
         WHERE t.fee > 0
           AND ${inScope(sql`t.wallet_id`, scope)}
         ORDER BY t.ts`);
      return rows.map((r) => ({
        chainId: r.chain_id,
        chainName: r.chain_name,
        ts: new Date(r.ts),
        failed: r.status === 'failed',
        fee: r.fee,
        feeAssetId: r.fee_asset_id,
      }));
    });
  }
}
