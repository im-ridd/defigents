import { schema, type Database } from '@defigents/db';
import { displayLogoUrl } from './logo-url.ts';
import { decimal } from '@defigents/core';
import { sql } from 'drizzle-orm';
import type { PoolYield } from './position-yield.ts';
import type { CampaignOffer, YieldOffer } from './yield-offers.ts';

interface OfferRow extends Row {
  apy: string;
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
  deposit_url: string | null;
  apy_base: string | null;
  apy_reward: string | null;
  il_risk: boolean;
}

interface Row extends Record<string, unknown> {
  chain_id: string;
  project: string;
  underlying: string[];
  tvl_usd: string;
}

interface RateRow extends Row {
  apy: string | null;
  apy_borrow: string | null;
}

/** Yields of DeFi pools (global reference data, block 3d). */
export class YieldsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Pools on the given chains whose deposits or loans have a known rate. */
  async pools(chainIds: readonly string[]): Promise<PoolYield[]> {
    if (chainIds.length === 0) return [];
    const { rows } = await this.#db.execute<RateRow>(sql`
      SELECT chain_id, project, underlying, tvl_usd::text AS tvl_usd, apy::text AS apy, apy_borrow::text AS apy_borrow
      FROM yield_pools
      WHERE (apy IS NOT NULL OR apy_borrow IS NOT NULL) AND chain_id IN ${[...new Set(chainIds)]}`);
    return rows.map((r) => ({
      chainId: r.chain_id,
      project: r.project,
      underlying: r.underlying,
      tvlUsd: decimal(r.tvl_usd),
      apy: r.apy === null ? null : decimal(r.apy),
      apyBorrow: r.apy_borrow === null ? null : decimal(r.apy_borrow),
    }));
  }

  /** Pools with a known APY on every network read, with what the suggestions show and filter on. */
  async offers(): Promise<YieldOffer[]> {
    const { rows } = await this.#db.execute<OfferRow>(sql`
      SELECT p.pool_id, chain_id, project, symbol, underlying, underlying_symbols,
             underlying_prices::text[] AS underlying_prices, tvl_usd::text AS tvl_usd, apy::text AS apy,
             apy_base::text AS apy_base, apy_reward::text AS apy_reward, stablecoin, il_risk, pool_meta,
             apy_mean_30d::text AS apy_mean_30d, apy_days, outlier, reward_symbols, p.url, l.url AS deposit_url
      FROM yield_pools p LEFT JOIN pool_links l ON l.pool_id = p.pool_id
      WHERE apy IS NOT NULL`);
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
      depositUrl: r.deposit_url,
      apyBase: r.apy_base === null ? null : decimal(r.apy_base),
      apyReward: r.apy_reward === null ? null : decimal(r.apy_reward),
      ilRisk: r.il_risk,
    }));
  }

  /** Incentive campaigns paid in tokens (block 3h). */
  async campaigns(): Promise<CampaignOffer[]> {
    const rows = await this.#db.select().from(schema.incentiveCampaigns);
    return rows.map((r) => ({
      id: r.id,
      chainId: r.chainId,
      name: r.name,
      action: r.action === 'pool' || r.action === 'hold' || r.action === 'stake' ? r.action : 'lend',
      protocol: r.protocol,
      protocolName: r.protocolName,
      depositSymbols: r.depositSymbols,
      // A price the provider did not know is stored as null inside the array.
      depositPrices: r.depositPrices.map((p: string | null) => (p === null ? null : decimal(p))),
      tvlUsd: decimal(r.tvlUsd),
      apr: decimal(r.apr),
      nativeApr: r.nativeApr === null ? null : decimal(r.nativeApr),
      rewardSymbols: r.rewardSymbols,
      endsAt: r.endsAt,
      url: r.url,
    }));
  }

  /**
   * Logos we know, by asset and by (upper-case) symbol, for the cards of the pools: the token's own
   * when we have seen it, else one of a token with the same symbol that is not spam.
   */
  async logos(
    assetIds: readonly string[],
    symbols: readonly string[],
  ): Promise<{ byAsset: Map<string, string>; bySymbol: Map<string, string> }> {
    const byAsset = new Map<string, string>();
    const bySymbol = new Map<string, string>();
    if (assetIds.length === 0 && symbols.length === 0) return { byAsset, bySymbol };
    const ids = assetIds.length === 0 ? [''] : [...new Set(assetIds)];
    const names = symbols.length === 0 ? [''] : [...new Set(symbols.map((s) => s.toUpperCase()))];
    const { rows } = await this.#db.execute<{ id: string; symbol: string | null; logo_url: string }>(sql`
      SELECT id, upper(symbol) AS symbol, logo_url FROM assets
      WHERE logo_url IS NOT NULL AND spam IS DISTINCT FROM true
        AND (id IN ${ids} OR upper(symbol) IN ${names})`);
    for (const row of rows) {
      const logo = displayLogoUrl(row.logo_url);
      if (logo === null) continue;
      byAsset.set(row.id, logo);
      if (row.symbol !== null && !bySymbol.has(row.symbol)) bySymbol.set(row.symbol, logo);
    }
    return { byAsset, bySymbol };
  }
}
