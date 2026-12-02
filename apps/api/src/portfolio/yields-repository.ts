import type { Database } from '@defigents/db';
import { decimal } from '@defigents/core';
import { sql } from 'drizzle-orm';
import type { PoolYield } from './position-yield.ts';

interface Row extends Record<string, unknown> {
  chain_id: string;
  project: string;
  underlying: string[];
  tvl_usd: string;
  apy: string;
}

/** Yields of DeFi pools (global reference data, block 3d). */
export class YieldsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Pools with a known APY on the given chains. */
  async pools(chainIds: readonly string[]): Promise<PoolYield[]> {
    if (chainIds.length === 0) return [];
    const { rows } = await this.#db.execute<Row>(sql`
      SELECT chain_id, project, underlying, tvl_usd::text AS tvl_usd, apy::text AS apy
      FROM yield_pools WHERE apy IS NOT NULL AND chain_id IN ${[...new Set(chainIds)]}`);
    return rows.map((r) => ({
      chainId: r.chain_id,
      project: r.project,
      underlying: r.underlying,
      tvlUsd: decimal(r.tvl_usd),
      apy: decimal(r.apy),
    }));
  }
}
