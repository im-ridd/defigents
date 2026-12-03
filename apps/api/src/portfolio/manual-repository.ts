import { MANUAL_ADDRESS, MANUAL_NAMESPACE, type ManualCoin } from '@defigents/core';
import {
  recordAudit,
  schema,
  tenantBalanceSnapshots,
  withTenant,
  type Database,
  type TenantContext,
  type Transaction,
} from '@defigents/db';
import { and, eq, sql } from 'drizzle-orm';
import { NotFoundError } from '../errors.ts';

const { balanceSnapshotRuns, historySync, walletChains, walletMovements, walletTransactions, wallets } = schema;

/** Transactions of the manual wallet are named `manual-<entry id>`. */
const HASH_PREFIX = 'manual-';
const SOURCE = 'manual';

export interface StoredEntry {
  readonly id: string;
  readonly assetId: string;
  /** Exact base units. */
  readonly raw: bigint;
  readonly acquiredAt: Date;
}

export interface NewEntry {
  readonly id: string;
  readonly coin: ManualCoin;
  readonly raw: bigint;
  readonly acquiredAt: Date;
}

/**
 * Entries made by hand (ADR 0022), kept as the transactions of the workspace's manual wallet: a
 * dated receipt per entry, then a fresh snapshot of the totals and a history marked complete, so
 * the totals and the value over time read them like any wallet's.
 */
export class ManualRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The workspace's manual wallet, if it has one. */
  async walletId(ctx: TenantContext): Promise<string | undefined> {
    return withTenant(this.#db, ctx, (tx) => this.#walletId(tx));
  }

  async #walletId(tx: Transaction): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: wallets.id })
      .from(wallets)
      .where(and(eq(wallets.namespace, MANUAL_NAMESPACE), eq(wallets.address, MANUAL_ADDRESS)));
    return row?.id;
  }

  async list(ctx: TenantContext): Promise<StoredEntry[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const walletId = await this.#walletId(tx);
      if (walletId === undefined) return [];
      const rows = await tx
        .select({
          hash: walletTransactions.hash,
          ts: walletTransactions.ts,
          assetId: walletMovements.assetId,
          delta: walletMovements.delta,
        })
        .from(walletTransactions)
        .innerJoin(
          walletMovements,
          and(
            eq(walletMovements.walletId, walletTransactions.walletId),
            eq(walletMovements.chainId, walletTransactions.chainId),
            eq(walletMovements.hash, walletTransactions.hash),
          ),
        )
        .where(and(eq(walletTransactions.walletId, walletId), eq(walletTransactions.source, SOURCE)));
      return rows
        .map((r) => ({
          id: r.hash.slice(HASH_PREFIX.length),
          assetId: r.assetId,
          raw: BigInt(r.delta),
          acquiredAt: r.ts,
        }))
        .toSorted((a, b) => b.acquiredAt.getTime() - a.acquiredAt.getTime());
    });
  }

  /** Records an entry (creating the manual wallet the first time) and the new totals. */
  add(ctx: TenantContext, entry: NewEntry, now: Date): Promise<void> {
    return withTenant(this.#db, ctx, async (tx) => {
      const walletId = (await this.#walletId(tx)) ?? (await this.#createWallet(tx, ctx));
      const { coin } = entry;
      const hash = `${HASH_PREFIX}${entry.id}`;
      await tx.insert(walletTransactions).values({
        tenantId: ctx.tenantId,
        walletId,
        chainId: coin.chainId,
        hash,
        blockNumber: 0n,
        ts: entry.acquiredAt,
        status: 'success',
        kind: 'receive',
        fee: null,
        feeAssetId: coin.assetId,
        counterparty: null,
        complete: true,
        source: SOURCE,
      });
      await tx.insert(walletMovements).values({
        tenantId: ctx.tenantId,
        walletId,
        chainId: coin.chainId,
        hash,
        assetId: coin.assetId,
        delta: entry.raw.toString(),
      });
      await tx
        .insert(walletChains)
        .values({ tenantId: ctx.tenantId, walletId, chainId: coin.chainId, source: SOURCE })
        .onConflictDoNothing();
      await this.#snapshot(tx, ctx, walletId, now);
      // The amount is the user's private data: the log keeps the coin only.
      await recordAudit(tx, ctx, { action: 'manual.entry.added', target: entry.id, data: { asset: coin.assetId } });
    });
  }

  async remove(ctx: TenantContext, entryId: string, now: Date): Promise<void> {
    return withTenant(this.#db, ctx, async (tx) => {
      const walletId = await this.#walletId(tx);
      if (walletId === undefined) throw new NotFoundError('Entry not found');
      const hash = `${HASH_PREFIX}${entryId}`;
      await tx
        .delete(walletMovements)
        .where(and(eq(walletMovements.walletId, walletId), eq(walletMovements.hash, hash)));
      const removed = await tx
        .delete(walletTransactions)
        .where(and(eq(walletTransactions.walletId, walletId), eq(walletTransactions.hash, hash)))
        .returning({ hash: walletTransactions.hash });
      if (removed.length === 0) throw new NotFoundError('Entry not found');
      await this.#snapshot(tx, ctx, walletId, now);
      await recordAudit(tx, ctx, { action: 'manual.entry.removed', target: entryId, data: {} });
    });
  }

  async #createWallet(tx: Transaction, ctx: TenantContext): Promise<string> {
    const [row] = await tx
      .insert(wallets)
      .values({ tenantId: ctx.tenantId, namespace: MANUAL_NAMESPACE, address: MANUAL_ADDRESS, label: 'Manual entries' })
      .returning({ id: wallets.id });
    if (!row) throw new Error('manual wallet insert returned no row');
    await recordAudit(tx, ctx, { action: 'wallet.added', target: row.id, data: { family: MANUAL_NAMESPACE } });
    return row.id;
  }

  /**
   * The totals of the entries as the wallet's newest snapshot, every chain of its entries covered
   * (a coin whose entries are all gone gets 0), and its history complete up to now: the value over
   * time is rebuilt backwards from here through the dated entries.
   */
  async #snapshot(tx: Transaction, ctx: TenantContext, walletId: string, now: Date): Promise<void> {
    const { rows } = await tx.execute<{ chain_id: string; asset_id: string; raw: string; decimals: number | null }>(sql`
      SELECT c.chain_id, coalesce(m.asset_id, '') AS asset_id, coalesce(sum(m.delta), 0)::text AS raw, a.decimals
        FROM wallet_chains c
        LEFT JOIN wallet_movements m ON m.wallet_id = c.wallet_id AND m.chain_id = c.chain_id
        LEFT JOIN assets a ON a.id = m.asset_id
       WHERE c.wallet_id = ${walletId}
       GROUP BY c.chain_id, m.asset_id, a.decimals`);
    const balances = rows.filter((r) => r.asset_id !== '');
    if (balances.length > 0) {
      await tx.insert(tenantBalanceSnapshots).values(
        balances.map((r) => ({
          tenantId: ctx.tenantId,
          walletId,
          assetId: r.asset_id,
          ts: now,
          raw: r.raw,
          decimals: String(r.decimals ?? 0),
          source: SOURCE,
        })),
      );
    }
    const chains = [...new Set(rows.map((r) => r.chain_id))];
    await tx.insert(balanceSnapshotRuns).values({
      tenantId: ctx.tenantId,
      walletId,
      ts: now,
      covered: chains,
      failed: [],
      sources: Object.fromEntries(chains.map((c) => [c, SOURCE])),
    });
    for (const chainId of chains) {
      await tx
        .insert(historySync)
        .values({ tenantId: ctx.tenantId, walletId, chainId, source: SOURCE, state: '', complete: true, syncedAt: now })
        .onConflictDoUpdate({
          target: [historySync.walletId, historySync.chainId],
          set: { complete: true, syncedAt: now, updatedAt: now, lastError: null },
        });
    }
  }
}
