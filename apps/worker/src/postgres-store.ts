import {
  CEX_NAMESPACE,
  decimal,
  parseAssetId,
  walletAddress,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type DecimalString,
  type Position,
  type Price,
} from '@defigents/core';
import {
  listWalletRefs,
  recordPrices,
  schema,
  tenantBalanceSnapshots,
  upsertAssets,
  withTenant,
  type Database,
} from '@defigents/db';
import { and, eq, gte, inArray, isNotNull, isNull, like, notInArray, sql } from 'drizzle-orm';
import type { ChainHoldings, Discovery, PortfolioStore, Snapshot, WalletRecord, WalletRef } from './store.ts';

const ROWS_PER_INSERT = 500;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Several providers may describe the same asset: earlier values win, later ones fill the gaps. */
export function mergeAssetInfo(assets: readonly AssetInfo[]): AssetInfo[] {
  const merged = new Map<AssetId, AssetInfo>();
  for (const asset of assets) {
    const known = merged.get(asset.assetId);
    merged.set(
      asset.assetId,
      known
        ? {
            ...known,
            decimals: known.decimals ?? asset.decimals,
            symbol: known.symbol ?? asset.symbol,
            name: known.name ?? asset.name,
            logoUrl: known.logoUrl ?? asset.logoUrl,
            spam: known.spam ?? asset.spam,
          }
        : asset,
    );
  }
  return [...merged.values()];
}

/** Figures of a position as stored: exact base units as strings (JSON has no bigint). */
export function positionData(p: Position): Record<string, unknown> {
  const units = (a: { raw: bigint; decimals: number }) => ({ raw: a.raw.toString(), decimals: a.decimals });
  const rate = (r: { apr?: DecimalString | undefined }) => (r.apr === undefined ? {} : { apr: r.apr });
  return {
    lines: p.lines.map((l) => ({ role: l.role, assetId: l.assetId, ...units(l.amount), ...rate(l) })),
    entries: p.entries.map((e) => ({
      name: e.name,
      assetId: e.assetId,
      ...units(e.amount),
      ...rate(e),
    })),
    next: p.next ? { at: p.next.at.toISOString(), assetId: p.next.assetId, ...units(p.next.amount) } : null,
    health: p.health
      ? {
          factor: p.health.factor ? units(p.health.factor) : null,
          collateralUsd: units(p.health.collateralUsd),
          debtUsd: units(p.health.debtUsd),
        }
      : null,
    ...rate(p),
  };
}

/** PortfolioStore on Postgres: tenant data always inside `withTenant`, global data through definer functions. */
export class PostgresPortfolioStore implements PortfolioStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  listWalletRefs(): Promise<WalletRef[]> {
    return listWalletRefs(this.#db);
  }

  async loadWallet(ref: WalletRef): Promise<WalletRecord | undefined> {
    const [row] = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({
          namespace: schema.wallets.namespace,
          address: schema.wallets.address,
          chainsCheckedAt: schema.wallets.chainsCheckedAt,
          managedWalletId: schema.wallets.managedWalletId,
          everHeld: sql<boolean>`exists (select 1 from wallet_chains c where c.wallet_id = ${schema.wallets.id})`,
        })
        .from(schema.wallets)
        .where(eq(schema.wallets.id, ref.walletId)),
    );
    if (!row) return undefined;
    return {
      ref,
      wallet: walletAddress(row.namespace, row.address),
      chainsCheckedAt: row.chainsCheckedAt ?? undefined,
      managed: row.managedWalletId !== null,
      managedWalletId: row.managedWalletId ?? undefined,
      everHeld: row.everHeld,
    };
  }

  /** The wallet's chains still read: not dormant, and not switched off for everyone (`chains.enabled`). */
  async activeChains(ref: WalletRef): Promise<ChainId[]> {
    const rows = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({ chainId: schema.walletChains.chainId })
        .from(schema.walletChains)
        .innerJoin(schema.chains, eq(schema.chains.id, schema.walletChains.chainId))
        .where(
          and(
            eq(schema.walletChains.walletId, ref.walletId),
            isNull(schema.walletChains.dormantSince),
            eq(schema.chains.enabled, true),
          ),
        ),
    );
    return rows.map((r) => r.chainId as ChainId);
  }

  async saveDiscovery(ref: WalletRef, discovery: Discovery, checkedAt: Date): Promise<void> {
    const { walletChains } = schema;
    const held = new Set(discovery.active.map((a) => a.chainId));
    const emptied = discovery.read.filter((chain) => !held.has(chain));
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      if (discovery.active.length > 0) {
        await tx
          .insert(walletChains)
          .values(
            discovery.active.map((a) => ({
              tenantId: ref.tenantId,
              walletId: ref.walletId,
              chainId: a.chainId,
              source: a.source,
            })),
          )
          // Holdings again on a dormant chain: active again, with its history.
          .onConflictDoUpdate({ target: [walletChains.walletId, walletChains.chainId], set: { dormantSince: null } });
      }
      if (emptied.length > 0) {
        await tx
          .update(walletChains)
          .set({ dormantSince: checkedAt })
          .where(
            and(
              eq(walletChains.walletId, ref.walletId),
              inArray(walletChains.chainId, emptied),
              isNull(walletChains.dormantSince),
            ),
          );
      }
      await tx.update(schema.wallets).set({ chainsCheckedAt: checkedAt }).where(eq(schema.wallets.id, ref.walletId));
    });
  }

  async latestHoldings(ref: WalletRef): Promise<ChainHoldings> {
    const { rows } = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx.execute<{ chain: string; asset_id: string | null; raw: string | null }>(sql`
        WITH latest AS (
          SELECT DISTINCT ON (c.chain) c.chain, r.ts
          FROM balance_snapshot_runs r CROSS JOIN LATERAL unnest(r.covered) AS c(chain)
          WHERE r.wallet_id = ${ref.walletId} AND r.ts > now() - interval '30 days'
          ORDER BY c.chain, r.ts DESC
        )
        SELECT l.chain, b.asset_id, b.raw::text AS raw
        FROM latest l
        LEFT JOIN tenant_balance_snapshots b
          ON b.wallet_id = ${ref.walletId} AND b.ts = l.ts AND starts_with(b.asset_id, l.chain || '/')`),
    );
    const holdings = new Map<ChainId, Map<AssetId, bigint>>();
    for (const row of rows) {
      const chain = holdings.get(row.chain as ChainId) ?? new Map<AssetId, bigint>();
      holdings.set(row.chain as ChainId, chain);
      const raw = row.raw === null ? 0n : BigInt(row.raw);
      if (row.asset_id !== null && raw !== 0n) chain.set(row.asset_id as AssetId, raw);
    }
    return holdings;
  }

  async saveSnapshot(ref: WalletRef, snapshot: Snapshot): Promise<void> {
    const seen = new Set<AssetId>();
    const rows = snapshot.balances
      .filter((b) => !seen.has(b.assetId) && seen.add(b.assetId))
      .map((b) => ({
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        assetId: b.assetId,
        ts: snapshot.ts,
        raw: b.amount.raw.toString(),
        decimals: String(b.amount.decimals),
        source: b.provenance.source,
      }));
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      for (const part of chunk(rows, ROWS_PER_INSERT)) await tx.insert(tenantBalanceSnapshots).values(part);
      await tx.insert(schema.balanceSnapshotRuns).values({
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        ts: snapshot.ts,
        covered: [...snapshot.covered],
        failed: snapshot.failed.map((f) => ({ chainId: f.chainId, reason: f.reason })),
        sources: Object.fromEntries(Object.entries(snapshot.sources).filter(([, v]) => v !== undefined)) as Record<
          string,
          string
        >,
      });
    });
  }

  async saveAssets(assets: readonly AssetInfo[]): Promise<void> {
    const records = mergeAssetInfo(assets).map((a) => ({
      id: a.assetId,
      chainId: parseAssetId(a.assetId).chainId,
      symbol: a.symbol,
      name: a.name,
      decimals: a.decimals,
      logoUrl: a.logoUrl,
      spam: a.spam,
      source: a.provenance.source,
    }));
    for (const part of chunk(records, ROWS_PER_INSERT)) await upsertAssets(this.#db, part);
  }

  async knownSpam(assets: readonly AssetId[]): Promise<Set<AssetId>> {
    if (assets.length === 0) return new Set();
    const rows = await this.#db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(and(inArray(schema.assets.id, [...new Set(assets)]), eq(schema.assets.spam, true)));
    return new Set(rows.map((r) => r.id as AssetId));
  }

  async unjudgedAssets(limit: number): Promise<AssetInfo[]> {
    const rows = await this.#db
      .select({ id: schema.assets.id, symbol: schema.assets.symbol, name: schema.assets.name })
      .from(schema.assets)
      .where(isNull(schema.assets.spam))
      .limit(limit);
    const fetchedAt = new Date();
    return rows.map((r) => ({
      assetId: r.id as AssetId,
      symbol: r.symbol ?? undefined,
      name: r.name ?? undefined,
      provenance: { source: 'spam-heuristic', fetchedAt },
    }));
  }

  async assetsToPrice(since: Date): Promise<AssetId[]> {
    const rows = await this.#db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(and(sql`${schema.assets.spam} IS DISTINCT FROM true`, gte(schema.assets.updatedAt, since)));
    return rows.map((r) => r.id as AssetId);
  }

  async exchangeCoinsToDescribe(): Promise<{ assetId: AssetId; symbol: string; usd: DecimalString }[]> {
    const { assets, latestPrices } = schema;
    const rows = await this.#db
      .select({ id: assets.id, symbol: assets.symbol, usd: latestPrices.usd })
      .from(assets)
      .innerJoin(latestPrices, eq(latestPrices.assetId, assets.id))
      .where(and(like(assets.chainId, `${CEX_NAMESPACE}:%`), isNull(assets.logoUrl), isNotNull(assets.symbol)));
    return rows.flatMap((r) =>
      r.symbol === null ? [] : [{ assetId: r.id as AssetId, symbol: r.symbol, usd: decimal(r.usd) }],
    );
  }

  async knownTokens(chain: ChainId, limit: number): Promise<AssetId[]> {
    const rows = await this.#db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(
        and(
          eq(schema.assets.chainId, chain),
          like(schema.assets.id, `${chain}/erc20:%`),
          sql`${schema.assets.spam} IS DISTINCT FROM true`,
        ),
      )
      .orderBy(sql`${schema.assets.updatedAt} DESC`)
      .limit(limit);
    return rows.map((r) => r.id as AssetId);
  }

  async savePositions(
    ref: WalletRef,
    read: readonly ChainId[],
    positions: readonly Position[],
    source: string,
    unread: readonly string[] = [],
  ): Promise<void> {
    if (read.length === 0) return;
    const rows = positions.map((p) => ({
      tenantId: ref.tenantId,
      walletId: ref.walletId,
      chainId: p.chainId,
      key: p.key,
      kind: p.kind,
      protocol: p.protocol,
      label: p.label,
      data: positionData(p),
      source,
      updatedAt: new Date(),
    }));
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      await tx
        .delete(schema.positions)
        .where(
          and(
            eq(schema.positions.walletId, ref.walletId),
            inArray(schema.positions.chainId, [...read]),
            unread.length > 0 ? notInArray(schema.positions.protocol, [...unread]) : undefined,
          ),
        );
      if (rows.length > 0) await tx.insert(schema.positions).values(rows);
    });
  }

  async savePrices(prices: readonly Price[]): Promise<void> {
    const records = prices.map((p) => ({
      assetId: p.assetId,
      ts: p.provenance.fetchedAt,
      usd: p.usd,
      source: p.provenance.source,
    }));
    for (const part of chunk(records, ROWS_PER_INSERT)) await recordPrices(this.#db, part);
  }
}
