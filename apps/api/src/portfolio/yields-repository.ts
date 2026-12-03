import type { Database } from '@defigents/db';
import { decimal } from '@defigents/core';
import { sql } from 'drizzle-orm';
import type { PoolYield } from './position-yield.ts';
import type { YieldOffer } from './yield-offers.ts';

interface OfferRow extends Row {
  pool_id: string;
  symbol: string;
  underlying_symbols: (string | null)[];
  underlying_prices: (string | null)[];
  stablecoin: boolean;
  pool_meta: string | null;
  apy_mean_30d: string | null;
  apy_days: number | null;
  outlier: boolean;
  reward_symbols: string[];
  url: string | null;
  apy_base: string | null;
  apy_reward: string | null;
  il_risk: boolean;
}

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

  /** Pools with a known APY on every network read, with what the suggestions show and filter on. */
  async offers(): Promise<YieldOffer[]> {
    const { rows } = await this.#db.execute<OfferRow>(sql`
      SELECT pool_id, chain_id, project, symbol, underlying, underlying_symbols, underlying_prices::text[] AS underlying_prices,
             tvl_usd::text AS tvl_usd, apy::text AS apy, apy_base::text AS apy_base, apy_reward::text AS apy_reward,
             stablecoin, il_risk, pool_meta, apy_mean_30d::text AS apy_mean_30d, apy_days, outlier,
             reward_symbols, url
      FROM yield_pools WHERE apy IS NOT NULL`);
    return rows.map((r) => ({
      poolId: r.pool_id,
      chainId: r.chain_id,
      project: r.project,
      symbol: r.symbol,
      underlying: r.underlying,
      underlyingSymbols: r.underlying_symbols,
      underlyingPrices: r.underlying_prices.map((p) => (p === null ? null : decimal(p))),
      tvlUsd: decimal(r.tvl_usd),
      apy: decimal(r.apy),
      stablecoin: r.stablecoin,
      poolMeta: r.pool_meta,
      apyMean30d: r.apy_mean_30d === null ? null : decimal(r.apy_mean_30d),
      apyDays: r.apy_days,
      outlier: r.outlier,
      rewardSymbols: r.reward_symbols,
      url: r.url,
      apyBase: r.apy_base === null ? null : decimal(r.apy_base),
      apyReward: r.apy_reward === null ? null : decimal(r.apy_reward),
      ilRisk: r.il_risk,
    }));
  }
}
