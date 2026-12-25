import { parseChainId, type AssetId, type ChainId, type VenueArrival } from '@defigents/core';
import { schema, withTenant, type Database, type Transaction } from '@defigents/db';
import { and, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { OperationRef } from './jobs/transfer-jobs.ts';
import type { AwaitedOperation, VenueMoveStore } from './jobs/venue-arrivals.ts';

const { agentOperations, managedWallets, walletMovements, wallets, walletTransactions } = schema;

/** The clock of a chain or a venue may be some seconds behind ours. */
const SKEW_MS = 60_000;

const awaited = or(eq(agentOperations.kind, 'venue-deposit'), eq(agentOperations.kind, 'venue-withdraw'));

/** The moves between managed wallets and venues that are on their way (ADR 0052), through `withTenant`. */
export class PostgresVenueMoveStore implements VenueMoveStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  awaiting(ref: OperationRef): Promise<AwaitedOperation | undefined> {
    return withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      const [row] = await tx
        .select({
          kind: agentOperations.kind,
          walletId: agentOperations.walletId,
          chainId: agentOperations.chainId,
          assetId: agentOperations.assetId,
          amount: agentOperations.amount,
          sentAt: agentOperations.sentAt,
          evmAddress: managedWallets.evmAddress,
          solanaAddress: managedWallets.solanaAddress,
        })
        .from(agentOperations)
        .innerJoin(managedWallets, eq(managedWallets.id, agentOperations.walletId))
        .where(
          and(
            eq(agentOperations.id, ref.operationId),
            awaited,
            inArray(agentOperations.status, ['sent', 'confirmed']),
            isNull(agentOperations.arrivedAt),
          ),
        );
      if (!row?.sentAt || row.amount === null) return undefined;
      const chain = row.chainId as ChainId;
      const evm = parseChainId(chain).namespace === 'eip155';
      const account = evm ? row.evmAddress?.toLowerCase() : row.solanaAddress;
      if (!account) return undefined;
      return {
        kind: row.kind as AwaitedOperation['kind'],
        chain,
        asset: row.assetId as AssetId,
        amount: BigInt(row.amount),
        sentAt: row.sentAt,
        account,
        readers: await readersOf(tx, row.walletId, account),
        claimed: await claimedBy(tx, ref.operationId, { ...row, sentAt: row.sentAt }),
      };
    });
  }

  received(ref: OperationRef, move: AwaitedOperation): Promise<readonly VenueArrival[]> {
    if (move.readers.length === 0) return Promise.resolve([]);
    return withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      const rows = await tx
        .select({ hash: walletMovements.hash, delta: walletMovements.delta, at: walletTransactions.ts })
        .from(walletMovements)
        .innerJoin(
          walletTransactions,
          and(
            eq(walletTransactions.walletId, walletMovements.walletId),
            eq(walletTransactions.chainId, walletMovements.chainId),
            eq(walletTransactions.hash, walletMovements.hash),
          ),
        )
        .where(
          and(
            inArray(walletMovements.walletId, [...move.readers]),
            eq(walletMovements.chainId, move.chain),
            eq(walletMovements.assetId, move.asset),
            sql`${walletMovements.delta} > 0`,
            gte(walletTransactions.ts, new Date(move.sentAt.getTime() - SKEW_MS)),
          ),
        );
      return rows.map((r) => ({ key: r.hash, at: r.at, amount: BigInt(r.delta) }));
    });
  }

  /**
   * A withdrawal ends here: also one the venue never answered about, and the transaction that paid it
   * is now known. A deposit keeps its own transaction.
   */
  async arrived(ref: OperationRef, { kind }: AwaitedOperation, arrival: VenueArrival): Promise<void> {
    const now = new Date();
    await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .update(agentOperations)
        .set({
          arrivedAt: arrival.at,
          status: 'confirmed',
          ...(kind === 'venue-withdraw' ? { txHash: arrival.key } : {}),
          finishedAt: sql`COALESCE(${agentOperations.finishedAt}, ${now.toISOString()}::timestamptz)`,
          updatedAt: now,
        })
        .where(and(eq(agentOperations.id, ref.operationId), isNull(agentOperations.arrivedAt))),
    );
  }
}

/** The read wallets at the managed wallet's address on the chain of the move. */
async function readersOf(tx: Transaction, managedWalletId: string, account: string): Promise<string[]> {
  const rows = await tx
    .select({ id: wallets.id })
    .from(wallets)
    .where(and(eq(wallets.managedWalletId, managedWalletId), eq(wallets.address, account)));
  return rows.map((r) => r.id);
}

/** What ended the other moves of the wallet: the same credit or payment never ends two. */
async function claimedBy(
  tx: Transaction,
  operationId: string,
  move: { readonly kind: string; readonly walletId: string; readonly chainId: string; readonly sentAt: Date },
): Promise<ReadonlySet<string>> {
  const rows = await tx
    .select({ txHash: agentOperations.txHash, arrivedAt: agentOperations.arrivedAt })
    .from(agentOperations)
    .where(
      and(
        ne(agentOperations.id, operationId),
        eq(agentOperations.walletId, move.walletId),
        eq(agentOperations.kind, move.kind),
        eq(agentOperations.chainId, move.chainId),
        isNotNull(agentOperations.arrivedAt),
        gte(agentOperations.arrivedAt, new Date(move.sentAt.getTime() - SKEW_MS)),
      ),
    );
  const keys = rows.map((r) => (move.kind === 'venue-withdraw' ? r.txHash : r.arrivedAt?.toISOString()));
  return new Set(keys.flatMap((key) => key ?? []));
}
