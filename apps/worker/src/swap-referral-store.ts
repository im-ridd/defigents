import type { AssetId, DecimalString } from '@defigents/core';
import {
  bookSwapReferral,
  schema,
  swapReferralsDue,
  withTenant,
  type Database,
  type DepositSwapRef,
} from '@defigents/db';
import { eq } from 'drizzle-orm';
import type { DeliveredSwap, ReferralStore } from './jobs/swap-referrals.ts';

const { depositSwaps } = schema;

/** The swaps to write in the referral book, each read inside its workspace. */
export class PostgresReferralStore implements ReferralStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  due(limit: number): Promise<readonly DepositSwapRef[]> {
    return swapReferralsDue(this.#db, limit);
  }

  async read({ tenantId, swapId }: DepositSwapRef): Promise<DeliveredSwap | undefined> {
    const { provider, sellAsset, sellAmount, appFeeBps } = depositSwaps;
    const [row] = await withTenant(this.#db, { tenantId }, (tx) =>
      tx.select({ provider, sellAsset, sellAmount, appFeeBps }).from(depositSwaps).where(eq(depositSwaps.id, swapId)),
    );
    return (
      row && {
        provider: row.provider,
        sell: row.sellAsset as AssetId,
        sellAmount: BigInt(row.sellAmount),
        appFeeBps: row.appFeeBps,
      }
    );
  }

  book(swapId: string, keptUsd: DecimalString): Promise<boolean> {
    return bookSwapReferral(this.#db, swapId, keptUsd);
  }
}
