import {
  amount,
  decimal,
  formatUnits,
  roundDecimal,
  type LedgerTransaction,
  type WalletFundsAlert,
} from '@defigents/core';
import { raiseAlert, schema, type Transaction } from '@defigents/db';
import { and, eq, gt, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import { errorText, log } from './log.ts';

const {
  agentOperations,
  assets,
  chains,
  latestPrices,
  managedWallets,
  swapOrders,
  walletMovements,
  wallets,
  walletTransactions,
} = schema;

/**
 * What moved on a managed wallet's chain without the app (ADR 0055), told when the wallet's history
 * reads it: funds received, or gone in a transaction the app did not send.
 */

/** A history read late, or for the first time, tells nothing old. */
const NEWS_MS = 24 * 3600_000;
/** Scams send worthless tokens, and dust in the real ones. */
const LEAST_USD = '0.5';
const ONCE_A_WEEK = 7 * 24 * 3600;
/** More digits than anyone reads. */
const SHOWN_DECIMALS = 8;

interface HistoryOf {
  readonly tenantId: string;
  readonly walletId: string;
  readonly chainId: string;
}

/** The app told it already, or will: a transaction it sent, a withdrawal from a venue on its way to the wallet. */
function appOperation(tx: Transaction) {
  const awaited = and(
    eq(agentOperations.walletId, managedWallets.id),
    eq(agentOperations.kind, 'venue-withdraw'),
    eq(agentOperations.assetId, walletMovements.assetId),
    inArray(agentOperations.status, ['sent', 'confirmed']),
    isNull(agentOperations.arrivedAt),
    // One that got lost does not keep the wallet quiet for ever.
    sql`${agentOperations.sentAt} > ${walletTransactions.ts} - interval '1 day'`,
    sql`${walletMovements.delta} > 0`,
  );
  return tx
    .select({ id: agentOperations.id })
    .from(agentOperations)
    .where(
      and(
        eq(agentOperations.chainId, walletMovements.chainId),
        or(eq(agentOperations.txHash, walletMovements.hash), awaited),
      ),
    );
}

const appSwap = (tx: Transaction) =>
  tx
    .select({ id: swapOrders.id })
    .from(swapOrders)
    .where(and(eq(swapOrders.chain, walletMovements.chainId), eq(swapOrders.txHash, walletMovements.hash)));

interface Movement {
  readonly hash: string;
  readonly managedWalletId: string;
  readonly wallet: string;
  readonly network: string;
  readonly delta: bigint;
  readonly text: string;
}

async function movementsOf(tx: Transaction, of: HistoryOf, hashes: readonly string[]): Promise<Movement[]> {
  const worth = sql`abs(${walletMovements.delta}) / power(10::numeric, ${assets.decimals}) * ${latestPrices.usd}`;
  const rows = await tx
    .select({
      hash: walletMovements.hash,
      delta: walletMovements.delta,
      symbol: assets.symbol,
      decimals: assets.decimals,
      managedWalletId: managedWallets.id,
      wallet: managedWallets.name,
      network: chains.name,
    })
    .from(walletMovements)
    .innerJoin(
      walletTransactions,
      and(
        eq(walletTransactions.walletId, walletMovements.walletId),
        eq(walletTransactions.chainId, walletMovements.chainId),
        eq(walletTransactions.hash, walletMovements.hash),
      ),
    )
    .innerJoin(wallets, eq(wallets.id, walletMovements.walletId))
    .innerJoin(managedWallets, eq(managedWallets.id, wallets.managedWalletId))
    .innerJoin(assets, eq(assets.id, walletMovements.assetId))
    .innerJoin(latestPrices, eq(latestPrices.assetId, walletMovements.assetId))
    .innerJoin(chains, eq(chains.id, walletMovements.chainId))
    .where(
      and(
        eq(walletMovements.walletId, of.walletId),
        eq(walletMovements.chainId, of.chainId),
        inArray(walletMovements.hash, [...hashes]),
        // An imported wallet has a past that is not news.
        gt(walletTransactions.ts, managedWallets.createdAt),
        sql`${assets.spam} IS NOT TRUE`,
        sql`${worth} >= ${LEAST_USD}::numeric`,
        notExists(appOperation(tx)),
        notExists(appSwap(tx)),
      ),
    );
  return rows.flatMap(({ delta, symbol, decimals, ...row }) => {
    if (symbol === null || decimals === null) return [];
    const raw = BigInt(delta);
    const units = decimal(formatUnits(amount(raw < 0n ? -raw : raw, decimals)));
    return [{ ...row, delta: raw, text: `${roundDecimal(units, SHOWN_DECIMALS)} ${symbol}` }];
  });
}

/** One message for a transaction: what left counts more than what came in with it. */
function fundsAlert(movements: readonly Movement[]): WalletFundsAlert | null {
  const out = movements.filter((m) => m.delta < 0n);
  const told = out.length > 0 ? out : movements;
  const [first] = told;
  if (first === undefined) return null;
  const { wallet, network } = first;
  const direction = out.length > 0 ? 'out' : 'in';
  return { kind: 'agents.wallet.funds', data: { direction, wallet, network, amounts: told.map((m) => m.text) } };
}

const isNews = (t: LedgerTransaction, now: number): boolean =>
  t.status === 'success' && t.accumulate !== true && t.movements.length > 0 && now - t.timestamp.getTime() < NEWS_MS;

/**
 * Tells the members of the transactions just stored, in the same transaction; nothing for a wallet that
 * is only read. A message that cannot be written never stops the history.
 */
export async function tellFunds(
  tx: Transaction,
  of: HistoryOf,
  stored: readonly LedgerTransaction[],
  now: number = Date.now(),
): Promise<void> {
  const news = stored.filter((t) => isNews(t, now)).sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  if (news.length === 0) return;
  try {
    await tx.transaction(async (inner) => {
      const hashes = news.map((t) => t.hash);
      const movements = await movementsOf(inner, of, hashes);
      for (const hash of hashes) {
        const mine = movements.filter((m) => m.hash === hash);
        const alert = fundsAlert(mine);
        if (alert === null) continue;
        const dedupKey = `funds:${mine[0]?.managedWalletId ?? ''}:${of.chainId}:${hash}`;
        await raiseAlert(inner, alert, { dedupKey, cooldownSeconds: ONCE_A_WEEK });
      }
    });
  } catch (error) {
    log.warn('funds alert not raised', { walletId: of.walletId, error: errorText(error) });
  }
}
