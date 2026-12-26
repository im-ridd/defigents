import { amount, formatUnits } from '@defigents/core';
import { schema, type Transaction } from '@defigents/db';
import { eq } from 'drizzle-orm';

const { agentOperations, assets, chains, managedWallets } = schema;

/** What an operation of a managed wallet is about, in words: only names and amounts (ADR 0043). */
export interface OperationFacts {
  readonly kind: string;
  readonly chainId: string;
  /** Null for a transfer, and on older moves. */
  readonly venue: string | null;
  readonly wallet: string;
  /** In whole units; `some` when the amount is not known. */
  readonly amount: string;
  readonly symbol: string;
  readonly network: string;
}

/** `received`, in base units, takes the place of the amount asked: a fee may have been kept from it. */
export async function operationFacts(
  tx: Transaction,
  operationId: string,
  received?: bigint,
): Promise<OperationFacts | undefined> {
  const [row] = await tx
    .select({
      kind: agentOperations.kind,
      chainId: agentOperations.chainId,
      venue: agentOperations.venue,
      amount: agentOperations.amount,
      wallet: managedWallets.name,
      symbol: assets.symbol,
      decimals: assets.decimals,
      network: chains.name,
    })
    .from(agentOperations)
    .innerJoin(managedWallets, eq(managedWallets.id, agentOperations.walletId))
    .leftJoin(assets, eq(assets.id, agentOperations.assetId))
    .leftJoin(chains, eq(chains.id, agentOperations.chainId))
    .where(eq(agentOperations.id, operationId));
  if (row === undefined) return undefined;
  const raw = received ?? (row.amount === null ? null : BigInt(row.amount));
  return {
    kind: row.kind,
    chainId: row.chainId,
    venue: row.venue,
    wallet: row.wallet,
    amount: raw === null || row.decimals === null ? 'some' : formatUnits(amount(raw, row.decimals)),
    symbol: row.symbol ?? 'tokens',
    network: row.network ?? 'its network',
  };
}
