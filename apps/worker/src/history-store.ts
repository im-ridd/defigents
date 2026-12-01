import type { ChainId, LedgerTransaction } from '@defigents/core';
import { schema, withTenant, type Database } from '@defigents/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { WalletRef } from './store.ts';

export interface HistorySyncRecord {
  readonly source: string;
  readonly state: string;
  readonly complete: boolean;
}

export interface HistoryStepRecord {
  readonly source: string;
  readonly transactions: readonly LedgerTransaction[];
  readonly state: string;
  readonly complete: boolean;
}

/** What the history jobs need from storage (Fase 4, ADR 0017); tests use an in-memory one. */
export interface HistoryStore {
  loadSync(ref: WalletRef, chain: ChainId): Promise<HistorySyncRecord | undefined>;
  /** Of the given hashes, those already stored for this wallet and chain. */
  knownHashes(ref: WalletRef, chain: ChainId, hashes: readonly string[]): Promise<Set<string>>;
  /** Transactions, movements and progress of one step, atomically: a crash never loses progress. */
  saveStep(ref: WalletRef, chain: ChainId, step: HistoryStepRecord): Promise<void>;
  saveError(ref: WalletRef, chain: ChainId, source: string, message: string): Promise<void>;
}

const MAX_ERROR = 300;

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
        })
        .from(schema.historySync)
        .where(and(eq(schema.historySync.walletId, ref.walletId), eq(schema.historySync.chainId, chain))),
    );
    return row;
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

  async saveStep(ref: WalletRef, chain: ChainId, step: HistoryStepRecord): Promise<void> {
    const base = { tenantId: ref.tenantId, walletId: ref.walletId, chainId: chain };
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      for (const t of step.transactions) {
        await tx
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
            complete: t.complete,
            source: t.source,
          })
          .onConflictDoUpdate({
            target: [
              schema.walletTransactions.walletId,
              schema.walletTransactions.chainId,
              schema.walletTransactions.hash,
            ],
            // Only running totals change once saved: they keep the latest time and block.
            set: {
              ts: sql`greatest(${schema.walletTransactions.ts}, excluded.ts)`,
              blockNumber: sql`greatest(${schema.walletTransactions.blockNumber}, excluded.block_number)`,
            },
            setWhere: sql.raw(t.accumulate === true ? 'true' : 'false'),
          });
        if (t.movements.length > 0) {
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
      }
      const sync = {
        source: step.source,
        state: step.state,
        complete: step.complete,
        lastError: null,
        updatedAt: new Date(),
      };
      await tx
        .insert(schema.historySync)
        .values({ ...base, ...sync })
        .onConflictDoUpdate({ target: [schema.historySync.walletId, schema.historySync.chainId], set: sync });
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
