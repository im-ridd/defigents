import type { AssetId, BalanceCheckpoint, BlockFlow, ChainId, LedgerTransaction } from '@defigents/core';
import { schema, withTenant, type Database, type Transaction } from '@defigents/db';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { StepProgress } from './jobs/step-due.ts';
import type { WalletRef } from './store.ts';
import { tellFunds } from './wallet-funds.ts';

export interface HistorySyncRecord {
  readonly source: string;
  readonly state: string;
  readonly complete: boolean;
  /** Block up to which every transaction is stored, when the adapter reports it. */
  readonly coveredBlock?: bigint | undefined;
  /** Where the balance check stopped (block 4d); undefined before the first check. */
  readonly checked?: BalanceCheckpoint | undefined;
}

/** Where a history stands, for the planner (see `isStepDue`). */
export type HistoryProgress = StepProgress;

export interface HistoryStepRecord {
  readonly source: string;
  readonly transactions: readonly LedgerTransaction[];
  readonly state: string;
  readonly complete: boolean;
  readonly coveredThrough?: bigint | undefined;
  /** Transactions whose programs cannot be read any more: stored as calling none. */
  readonly unreadable?: readonly string[] | undefined;
}

export interface BalanceCheckRecord {
  /** Balance changes the history did not explain, as transactions of their own. */
  readonly transactions: readonly LedgerTransaction[];
  readonly checkpoint: BalanceCheckpoint;
  /** False while the check has not reached the covered block: the history is not complete yet. */
  readonly done: boolean;
}

/** What the history jobs need from storage (Fase 4, ADR 0017); tests use an in-memory one. */
export interface HistoryStore {
  loadSync(ref: WalletRef, chain: ChainId): Promise<HistorySyncRecord | undefined>;
  /** Progress of every history of the wallet, by chain. */
  progress(ref: WalletRef): Promise<Map<ChainId, HistoryProgress>>;
  /** Of the given hashes, those already stored for this wallet and chain. */
  knownHashes(ref: WalletRef, chain: ChainId, hashes: readonly string[]): Promise<Set<string>>;
  /**
   * Hashes of the transactions a source stored for this wallet and chain before their programs
   * were read (Fase 2 A4), at most `limit`.
   */
  unreadPrograms(ref: WalletRef, chain: ChainId, source: string, limit: number): Promise<string[]>;
  /** Transactions, movements and progress of one step, atomically: a crash never loses progress. */
  saveStep(ref: WalletRef, chain: ChainId, step: HistoryStepRecord): Promise<void>;
  saveError(ref: WalletRef, chain: ChainId, source: string, message: string): Promise<void>;
  /** Net native change per block (movements minus fees) in (after, to], ascending. */
  nativeFlows(ref: WalletRef, chain: ChainId, asset: AssetId, after: bigint, to: bigint): Promise<BlockFlow[]>;
  saveBalanceCheck(ref: WalletRef, chain: ChainId, check: BalanceCheckRecord): Promise<void>;
}

const MAX_ERROR = 300;

interface Base {
  tenantId: string;
  walletId: string;
  chainId: ChainId;
}

/**
 * Inserts transactions and their movements; running totals add up, the others are kept as first saved.
 * Returns the ones that were not stored yet.
 */
async function insertTransactions(
  tx: Transaction,
  base: Base,
  transactions: readonly LedgerTransaction[],
): Promise<LedgerTransaction[]> {
  const fresh: LedgerTransaction[] = [];
  for (const t of transactions) {
    const [written] = await tx
      .insert(schema.walletTransactions)
      .values({
        ...base,
        hash: t.hash,
        blockNumber: t.blockNumber,
        ts: t.timestamp,
        status: t.status,
        kind: t.kind,
        fee: t.fee === null ? null : t.fee.toString(),
        feeAssetId: t.feeAsset,
        counterparty: t.counterparty,
        programs: t.programs === undefined ? null : [...t.programs],
        complete: t.complete,
        source: t.source,
      })
      .onConflictDoUpdate({
        target: [schema.walletTransactions.walletId, schema.walletTransactions.chainId, schema.walletTransactions.hash],
        // Running totals keep the latest time and block; a transaction read again for its programs
        // (Fase 2 A4) gets them. Nothing else changes once saved.
        set:
          t.accumulate === true
            ? {
                ts: sql`greatest(${schema.walletTransactions.ts}, excluded.ts)`,
                blockNumber: sql`greatest(${schema.walletTransactions.blockNumber}, excluded.block_number)`,
              }
            : { programs: sql`excluded.programs` },
        setWhere:
          t.accumulate === true
            ? sql`true`
            : sql`${schema.walletTransactions.programs} IS NULL AND excluded.programs IS NOT NULL`,
      })
      // Postgres sets `xmax` on the rows it updates, not on the ones it inserts.
      .returning({ isNew: sql<boolean>`xmax = 0` });
    if (written?.isNew === true) fresh.push(t);
    if (t.movements.length === 0) continue;
    await tx
      .insert(schema.walletMovements)
      .values(t.movements.map((m) => ({ ...base, hash: t.hash, assetId: m.assetId, delta: m.delta.toString() })))
      .onConflictDoUpdate({
        target: [
          schema.walletMovements.walletId,
          schema.walletMovements.chainId,
          schema.walletMovements.hash,
          schema.walletMovements.assetId,
        ],
        set: { delta: sql`${schema.walletMovements.delta} + excluded.delta` },
        setWhere: sql.raw(t.accumulate === true ? 'true' : 'false'),
      });
  }
  return fresh;
}

/** HistoryStore on Postgres, every access inside `withTenant` (ADR 0004). */
export class PostgresHistoryStore implements HistoryStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async loadSync(ref: WalletRef, chain: ChainId): Promise<HistorySyncRecord | undefined> {
    const [row] = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({
          source: schema.historySync.source,
          state: schema.historySync.state,
          complete: schema.historySync.complete,
          coveredBlock: schema.historySync.coveredBlock,
          checkedBlock: schema.historySync.checkedBlock,
          checkedBalance: schema.historySync.checkedBalance,
        })
        .from(schema.historySync)
        .where(and(eq(schema.historySync.walletId, ref.walletId), eq(schema.historySync.chainId, chain))),
    );
    if (!row) return undefined;
    const { checkedBlock, checkedBalance, coveredBlock, ...rest } = row;
    return {
      ...rest,
      coveredBlock: coveredBlock ?? undefined,
      checked:
        checkedBlock === null || checkedBalance === null
          ? undefined
          : { block: checkedBlock, balance: BigInt(checkedBalance) },
    };
  }

  async progress(ref: WalletRef): Promise<Map<ChainId, HistoryProgress>> {
    const rows = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({
          chainId: schema.historySync.chainId,
          complete: schema.historySync.complete,
          syncedAt: schema.historySync.syncedAt,
          updatedAt: schema.historySync.updatedAt,
          lastError: schema.historySync.lastError,
        })
        .from(schema.historySync)
        .where(eq(schema.historySync.walletId, ref.walletId)),
    );
    return new Map(
      rows.map((r) => [
        r.chainId as ChainId,
        {
          complete: r.complete,
          syncedAt: r.syncedAt ?? undefined,
          updatedAt: r.updatedAt,
          failing: r.lastError !== null,
        },
      ]),
    );
  }

  async knownHashes(ref: WalletRef, chain: ChainId, hashes: readonly string[]): Promise<Set<string>> {
    if (hashes.length === 0) return new Set();
    const rows = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({ hash: schema.walletTransactions.hash })
        .from(schema.walletTransactions)
        .where(
          and(
            eq(schema.walletTransactions.walletId, ref.walletId),
            eq(schema.walletTransactions.chainId, chain),
            inArray(schema.walletTransactions.hash, [...hashes]),
          ),
        ),
    );
    return new Set(rows.map((r) => r.hash));
  }

  async unreadPrograms(ref: WalletRef, chain: ChainId, source: string, limit: number): Promise<string[]> {
    const rows = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({ hash: schema.walletTransactions.hash })
        .from(schema.walletTransactions)
        .where(
          and(
            eq(schema.walletTransactions.walletId, ref.walletId),
            eq(schema.walletTransactions.chainId, chain),
            eq(schema.walletTransactions.source, source),
            isNull(schema.walletTransactions.programs),
          ),
        )
        .orderBy(desc(schema.walletTransactions.ts))
        .limit(limit),
    );
    return rows.map((r) => r.hash);
  }

  async saveStep(ref: WalletRef, chain: ChainId, step: HistoryStepRecord): Promise<void> {
    const base = { tenantId: ref.tenantId, walletId: ref.walletId, chainId: chain };
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      const fresh = await insertTransactions(tx, base, step.transactions);
      await tellFunds(tx, base, fresh);
      if (step.unreadable && step.unreadable.length > 0) {
        await tx
          .update(schema.walletTransactions)
          .set({ programs: [] })
          .where(
            and(
              eq(schema.walletTransactions.walletId, ref.walletId),
              eq(schema.walletTransactions.chainId, chain),
              inArray(schema.walletTransactions.hash, [...step.unreadable]),
              isNull(schema.walletTransactions.programs),
            ),
          );
      }
      const sync = {
        source: step.source,
        state: step.state,
        complete: step.complete,
        coveredBlock: step.coveredThrough ?? null,
        lastError: null,
        updatedAt: new Date(),
        syncedAt: new Date(),
      };
      await tx
        .insert(schema.historySync)
        .values({ ...base, ...sync })
        .onConflictDoUpdate({ target: [schema.historySync.walletId, schema.historySync.chainId], set: sync });
    });
  }

  async nativeFlows(ref: WalletRef, chain: ChainId, asset: AssetId, after: bigint, to: bigint): Promise<BlockFlow[]> {
    const { rows } = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx.execute<{ block: string; delta: string }>(sql`
        SELECT t.block_number::text AS block,
               sum(coalesce(m.delta, 0) - CASE WHEN t.fee_asset_id = ${asset} THEN coalesce(t.fee, 0) ELSE 0 END)::text AS delta
        FROM wallet_transactions t
        LEFT JOIN wallet_movements m
          ON m.wallet_id = t.wallet_id AND m.chain_id = t.chain_id AND m.hash = t.hash AND m.asset_id = ${asset}
        WHERE t.wallet_id = ${ref.walletId} AND t.chain_id = ${chain}
          AND t.block_number > ${after} AND t.block_number <= ${to}
        GROUP BY t.block_number ORDER BY t.block_number`),
    );
    return rows.map((r) => ({ block: BigInt(r.block), delta: BigInt(r.delta) }));
  }

  async saveBalanceCheck(ref: WalletRef, chain: ChainId, check: BalanceCheckRecord): Promise<void> {
    const base = { tenantId: ref.tenantId, walletId: ref.walletId, chainId: chain };
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      await insertTransactions(tx, base, check.transactions);
      await tx
        .update(schema.historySync)
        .set({
          checkedBlock: check.checkpoint.block,
          checkedBalance: check.checkpoint.balance.toString(),
          ...(check.done ? {} : { complete: false }),
          updatedAt: new Date(),
        })
        .where(and(eq(schema.historySync.walletId, ref.walletId), eq(schema.historySync.chainId, chain)));
    });
  }

  async saveError(ref: WalletRef, chain: ChainId, source: string, message: string): Promise<void> {
    const lastError = message.slice(0, MAX_ERROR);
    await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .insert(schema.historySync)
        .values({ tenantId: ref.tenantId, walletId: ref.walletId, chainId: chain, source, state: '', lastError })
        .onConflictDoUpdate({
          target: [schema.historySync.walletId, schema.historySync.chainId],
          set: { lastError, updatedAt: new Date() },
        }),
    );
  }
}
