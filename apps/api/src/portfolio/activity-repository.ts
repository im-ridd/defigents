import { schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import type { SpamMode } from '@defigents/api-contract';
import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { decimal, type DecimalString } from '@defigents/core';
import { displayLogoUrl } from './logo-url.ts';
import { inScope, type WalletScope } from './wallet-scope.ts';

const { assets, chains, historySync, latestPrices, prices, walletMovements, walletTransactions, wallets } = schema;

export interface ActivityFilter {
  readonly scope: WalletScope;
  readonly chainId?: string | undefined;
  /** Only transactions moving one of these assets. */
  readonly assetIds?: readonly string[] | undefined;
  /** Rows strictly older than this (ts, then hash) position. */
  readonly before?: { ts: Date; hash: string } | undefined;
  readonly limit: number;
  readonly spam: SpamMode;
  readonly includeDust: boolean;
}

export interface ActivityRow {
  walletId: string;
  walletLabel: string;
  chainId: string;
  chainName: string;
  hash: string;
  blockNumber: bigint;
  ts: Date;
  kind: string;
  fee: string | null;
  feeAssetId: string;
  counterparty: string | null;
  complete: boolean;
}

export interface MovementRow {
  walletId: string;
  chainId: string;
  hash: string;
  assetId: string;
  delta: string;
}

export interface AssetMetaRow {
  id: string;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  logoUrl: string | null;
  spam: boolean | null;
  /** A price provider knows the token: real tokens have prices, fake lookalikes do not. */
  priced: boolean;
}

/**
 * Below this value (USD, at today's price) a transaction sent by someone else is dust: scam
 * "dusting", memo spam of 0.001 HIVE/STEEM, micro-payouts of games (5 cents: the user's choice of 2026-12-03).
 */
export const DUST_USD = '0.05';

const sameTx = sql`m.wallet_id = ${walletTransactions.walletId} and m.chain_id = ${walletTransactions.chainId}
  and m.hash = ${walletTransactions.hash}`;
/** Trusted: the native coin, or a token not flagged as spam that a price provider knows. */
const trusted = sql`(m.asset_id like '%/slip44:%'
  or (coalesce(a.spam, false) = false and exists (select 1 from ${latestPrices} p where p.asset_id = m.asset_id)))`;
const anyTrusted = sql`exists (select 1 from ${walletMovements} m left join ${assets} a on a.id = m.asset_id
  where ${sameTx} and ${trusted})`;

/**
 * Spam: someone else sent the transaction (no fee for the wallet) and it moved nothing the wallet
 * cares about: only assets flagged as spam or unknown to every price source, or no fungible asset
 * at all (NFT airdrops, fake "transfers" of address-poisoning contracts).
 */
function spam(): SQL {
  return sql`(${walletTransactions.fee} is null and not ${anyTrusted})`;
}

/**
 * Dust: someone else sent it, and what it moved that the wallet cares about is worth less than
 * DUST_USD at today's price (spam tokens riding along are ignored). Never dust when a trusted
 * asset has no decimals or no price.
 */
function dust(): SQL {
  const latestPrice = sql`(select p.usd from ${latestPrices} p where p.asset_id = m.asset_id)`;
  const unvalued = sql`exists (select 1 from ${walletMovements} m left join ${assets} a on a.id = m.asset_id
    where ${sameTx} and ${trusted} and (a.decimals is null or ${latestPrice} is null))`;
  const value = sql`(select sum(abs(m.delta) * ${latestPrice} / power(10::numeric, a.decimals))
    from ${walletMovements} m join ${assets} a on a.id = m.asset_id where ${sameTx} and ${trusted})`;
  return sql`(${walletTransactions.fee} is null and ${anyTrusted} and not ${unvalued}
    and ${value} < ${DUST_USD}::numeric)`;
}

/** Reads of the transaction history (ADR 0017). Every query runs under RLS (`withTenant`). */
export class ActivityRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  page(ctx: TenantContext, filter: ActivityFilter): Promise<ActivityRow[]> {
    // Every kind is listed, rewards and staking too (the user's choice of 2026-12-03).
    const conditions: SQL[] = [inScope(walletTransactions.walletId, filter.scope)];
    if (filter.chainId) conditions.push(eq(walletTransactions.chainId, filter.chainId));
    if (filter.assetIds && filter.assetIds.length > 0) {
      conditions.push(sql`exists (select 1 from ${walletMovements} m where ${sameTx}
        and m.asset_id in ${[...filter.assetIds]})`);
    }
    if (filter.before) {
      const { ts, hash } = filter.before;
      const older = or(
        lt(walletTransactions.ts, ts),
        and(eq(walletTransactions.ts, ts), lt(walletTransactions.hash, hash)),
      );
      if (older) conditions.push(older);
    }
    if (filter.spam === 'hide') conditions.push(sql`not ${spam()}`);
    if (!filter.includeDust) conditions.push(sql`not ${dust()}`);
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select({
          walletId: walletTransactions.walletId,
          walletLabel: wallets.label,
          chainId: walletTransactions.chainId,
          chainName: chains.name,
          hash: walletTransactions.hash,
          blockNumber: walletTransactions.blockNumber,
          ts: walletTransactions.ts,
          kind: walletTransactions.kind,
          fee: walletTransactions.fee,
          feeAssetId: walletTransactions.feeAssetId,
          counterparty: walletTransactions.counterparty,
          complete: walletTransactions.complete,
        })
        .from(walletTransactions)
        .innerJoin(wallets, eq(wallets.id, walletTransactions.walletId))
        .innerJoin(chains, eq(chains.id, walletTransactions.chainId))
        .where(and(...conditions))
        .orderBy(desc(walletTransactions.ts), desc(walletTransactions.hash))
        .limit(filter.limit),
    );
  }

  movements(
    ctx: TenantContext,
    rows: readonly { walletId: string; chainId: string; hash: string }[],
  ): Promise<MovementRow[]> {
    if (rows.length === 0) return Promise.resolve([]);
    const hashes = [...new Set(rows.map((r) => r.hash))];
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select({
          walletId: walletMovements.walletId,
          chainId: walletMovements.chainId,
          hash: walletMovements.hash,
          assetId: walletMovements.assetId,
          delta: walletMovements.delta,
        })
        .from(walletMovements)
        .where(inArray(walletMovements.hash, hashes)),
    );
  }

  async assetMeta(ids: readonly string[]): Promise<AssetMetaRow[]> {
    if (ids.length === 0) return [];
    const rows = await this.#db
      .select({
        id: assets.id,
        symbol: assets.symbol,
        name: assets.name,
        decimals: assets.decimals,
        logoUrl: assets.logoUrl,
        spam: assets.spam,
        priced: sql<boolean>`exists (select 1 from ${latestPrices} p where p.asset_id = ${assets.id})`,
      })
      .from(assets)
      .where(inArray(assets.id, [...ids]));
    return rows.map((row) => ({ ...row, logoUrl: displayLogoUrl(row.logoUrl) }));
  }

  /**
   * Each asset's last price at or before its moment, at most `maxAgeMs` older (the value of a swap
   * when it was made). Global prices: no tenant data. Keyed `assetId|ISO time`.
   */
  async pricesBefore(
    moments: readonly { assetId: string; at: Date }[],
    maxAgeMs: number,
  ): Promise<Map<string, DecimalString>> {
    if (moments.length === 0) return new Map();
    const wanted = JSON.stringify(moments.map((m) => ({ asset_id: m.assetId, at: m.at.toISOString() })));
    const { rows } = await this.#db.execute<{ asset_id: string; at: Date | string; usd: string | null }>(sql`
      SELECT q.asset_id, q.at, p.usd::text AS usd
        FROM jsonb_to_recordset(${wanted}::jsonb) AS q(asset_id text, at timestamptz)
        LEFT JOIN LATERAL (
          SELECT usd FROM ${prices} WHERE asset_id = q.asset_id AND ts <= q.at
             AND ts > q.at - make_interval(secs => ${maxAgeMs / 1000})
           ORDER BY ts DESC LIMIT 1
        ) p ON true`);
    return new Map(
      rows.flatMap((r) => (r.usd === null ? [] : [[`${r.asset_id}|${new Date(r.at).toISOString()}`, decimal(r.usd)]])),
    );
  }

  /** Networks with at least one transaction the Activity lists, for the wallets in view. */
  networks(ctx: TenantContext, scope: WalletScope): Promise<{ chainId: string; name: string }[]> {
    const listed = and(
      eq(walletTransactions.walletId, historySync.walletId),
      eq(walletTransactions.chainId, historySync.chainId),
    );
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .selectDistinct({ chainId: historySync.chainId, name: chains.name })
        .from(historySync)
        .innerJoin(chains, eq(chains.id, historySync.chainId))
        .where(
          and(inScope(historySync.walletId, scope), sql`exists (select 1 from ${walletTransactions} where ${listed})`),
        )
        .orderBy(chains.name),
    );
  }

  /** Every asset the wallets in view ever moved. */
  async movedAssetIds(ctx: TenantContext, scope: WalletScope): Promise<string[]> {
    const rows = await withTenant(this.#db, ctx, (tx) =>
      tx
        .selectDistinct({ assetId: walletMovements.assetId })
        .from(walletMovements)
        .where(inScope(walletMovements.walletId, scope)),
    );
    return rows.map((r) => r.assetId);
  }

  /** The wallets in view whose older history is still being read (not failing), with their networks. */
  async syncing(
    ctx: TenantContext,
    scope: WalletScope,
  ): Promise<{ walletId: string; label: string; chains: string[] }[]> {
    const rows = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ walletId: historySync.walletId, label: wallets.label, chain: chains.name })
        .from(historySync)
        .innerJoin(wallets, eq(wallets.id, historySync.walletId))
        .innerJoin(chains, eq(chains.id, historySync.chainId))
        .where(
          and(eq(historySync.complete, false), isNull(historySync.lastError), inScope(historySync.walletId, scope)),
        )
        .orderBy(wallets.label, chains.name),
    );
    return [...Map.groupBy(rows, (r) => r.walletId)].map(([id, group]) => ({
      walletId: id,
      label: group[0]?.label ?? '',
      chains: group.map((g) => g.chain),
    }));
  }
}
