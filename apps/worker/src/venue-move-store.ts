import {
  ARCH,
  parseChainId,
  venueOfMove,
  type AssetId,
  type ChainId,
  type VenueArrival,
  type VenueMoveAlert,
} from '@defigents/core';
import { raiseAlert, schema, withTenant, type Database, type Transaction } from '@defigents/db';
import { and, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { OperationRef } from './jobs/transfer-jobs.ts';
import type { AwaitedOperation, VenueMoveStore } from './jobs/venue-arrivals.ts';
import { operationFacts, type OperationFacts } from './operation-facts.ts';

const { agentOperations, archAccounts, managedWallets, walletMovements, wallets, walletTransactions } = schema;

/** The clock of a chain or a venue may be some seconds behind ours. */
const SKEW_MS = 60_000;

/** A move arrives once, and is late once. */
const ONCE_A_WEEK = 7 * 24 * 3600;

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
          venue: agentOperations.venue,
          amount: agentOperations.amount,
          sentAt: agentOperations.sentAt,
          status: agentOperations.status,
          txHash: agentOperations.txHash,
          destination: agentOperations.destination,
          finishedAt: agentOperations.finishedAt,
          evmAddress: managedWallets.evmAddress,
          solanaAddress: managedWallets.solanaAddress,
          archAddress: archAccounts.address,
        })
        .from(agentOperations)
        .innerJoin(managedWallets, eq(managedWallets.id, agentOperations.walletId))
        .leftJoin(archAccounts, eq(archAccounts.walletId, agentOperations.walletId))
        .where(
          and(
            eq(agentOperations.id, ref.operationId),
            awaited,
            inArray(agentOperations.status, ['sent', 'confirmed']),
            isNull(agentOperations.arrivedAt),
          ),
        );
      const venue = row && venueOfMove(row.venue, row.chainId);
      if (!venue || !row.sentAt || row.amount === null) return undefined;
      const chain = row.chainId as ChainId;
      const evm = parseChainId(chain).namespace === 'eip155';
      const address = evm ? row.evmAddress?.toLowerCase() : row.solanaAddress;
      const account = venue.venue === ARCH ? row.archAddress : address;
      if (!address || !account) return undefined;
      return {
        kind: row.kind as AwaitedOperation['kind'],
        venue: venue.venue,
        chain,
        asset: row.assetId as AssetId,
        amount: BigInt(row.amount),
        sentAt: row.sentAt,
        account,
        // From Arch the USDC can go straight to another wallet (ADR 0060).
        readers: await readersOf(tx, row.kind === 'venue-withdraw' && venue.venue === ARCH ? row.destination : address),
        claimed: await claimedBy(tx, ref.operationId, { ...row, sentAt: row.sentAt }),
        arrival: venue.accountMoves === 'transaction' && venue.venue !== ARCH ? ownArrival(row) : undefined,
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
   * is now known; Arch's bridge does not tell it, and then the arrival carries our own id. A deposit keeps its own
   * transaction. The members are told in the same transaction.
   */
  async arrived(ref: OperationRef, { kind }: AwaitedOperation, arrival: VenueArrival): Promise<void> {
    const now = new Date();
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      const ended = await tx
        .update(agentOperations)
        .set({
          arrivedAt: arrival.at,
          status: 'confirmed',
          ...(kind === 'venue-withdraw' && arrival.key !== ref.operationId ? { txHash: arrival.key } : {}),
          finishedAt: sql`COALESCE(${agentOperations.finishedAt}, ${now.toISOString()}::timestamptz)`,
          updatedAt: now,
        })
        .where(and(eq(agentOperations.id, ref.operationId), isNull(agentOperations.arrivedAt)))
        .returning({ id: agentOperations.id });
      if (ended.length > 0) await tellMove(tx, ref, 'arrived', arrival.amount);
    });
  }

  async returned(ref: OperationRef, reason: string): Promise<void> {
    const now = new Date();
    await withTenant(this.#db, { tenantId: ref.tenantId }, async (tx) => {
      const ended = await tx
        .update(agentOperations)
        .set({ status: 'failed', error: reason, finishedAt: now, updatedAt: now })
        .where(
          and(
            eq(agentOperations.id, ref.operationId),
            isNull(agentOperations.arrivedAt),
            inArray(agentOperations.status, ['sent', 'confirmed']),
          ),
        )
        .returning({ id: agentOperations.id });
      if (ended.length > 0) await tellMove(tx, ref, 'returned');
    });
  }

  async late(ref: OperationRef): Promise<void> {
    await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) => tellMove(tx, ref, 'late'));
  }
}

function moveAlert(
  { kind, chainId, venue: named, ...names }: OperationFacts,
  stage: VenueMoveAlert['data']['stage'],
): VenueMoveAlert | undefined {
  const venue = venueOfMove(named, chainId);
  if (venue === undefined) return undefined;
  const direction = kind === 'venue-deposit' ? 'deposit' : 'withdraw';
  return { kind: 'agents.venue.move', data: { direction, stage, venue: venue.name, ...names } };
}

async function tellMove(
  tx: Transaction,
  { operationId }: OperationRef,
  stage: VenueMoveAlert['data']['stage'],
  received?: bigint,
): Promise<void> {
  const facts = await operationFacts(tx, operationId, received);
  const alert = facts === undefined ? undefined : moveAlert(facts, stage);
  if (alert === undefined) return;
  await raiseAlert(tx, alert, { dedupKey: `venue-move-${stage}:${operationId}`, cooldownSeconds: ONCE_A_WEEK });
}

/** On a venue moved by the wallet's own transactions, the final one took the USDC to the other side. */
function ownArrival(row: {
  readonly status: string;
  readonly txHash: string | null;
  readonly finishedAt: Date | null;
  readonly amount: string | null;
}): VenueArrival | undefined {
  const { status, txHash, finishedAt, amount } = row;
  if (status !== 'confirmed' || txHash === null || finishedAt === null || amount === null) return undefined;
  return { key: txHash, at: finishedAt, amount: BigInt(amount) };
}

/** The read wallets, of the managed ones, at an address. */
async function readersOf(tx: Transaction, address: string): Promise<string[]> {
  const rows = await tx
    .select({ id: wallets.id })
    .from(wallets)
    .where(and(isNotNull(wallets.managedWalletId), eq(wallets.address, address)));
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
