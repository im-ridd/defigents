import {
  OWN_SWAP_WATCHED_MS,
  parseAssetId,
  swapCoinCatalogue,
  type AssetId,
  type DepositSwapAlert,
  type DepositSwapCoin,
  type DepositSwapStage,
  type DepositSwapTrouble,
  type OwnSwapPurpose,
  type OwnTransactionStatus,
  type SwapCoin,
} from '@defigents/core';
import { claimOwnSwaps, raiseAlert, savedSwapCoins, schema, withTenant, type Database } from '@defigents/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import type {
  NewTransaction,
  OwnSwapHitch,
  OwnSwapLook,
  OwnSwapRef,
  OwnSwapStore,
  StoredOwnSwap,
  StoredTransaction,
} from './own-swap-store.ts';

const {
  depositSwapHitches: hitches,
  depositSwapProgress: progressTable,
  depositSwapRuns: runs,
  depositSwaps,
  depositSwapTransactions: sent,
} = schema;

/** Longer than the slowest look: every question to the worker and to the signer until it gives up. */
const LEASE_SECONDS = 300;
/** A swap ends once: longer than anybody watches one. */
const ONCE_SECONDS = (2 * OWN_SWAP_WATCHED_MS) / 1000;
/** The names of the coins are read again this often: only messages use them. */
const COINS_MS = 10 * 60_000;

/** Of a message only the beginning is worth keeping. */
const MESSAGE_LENGTH = 300;

const units = (value: string | null): bigint | null => (value === null ? null : BigInt(value));
const text = (value: bigint | null): string | null => value?.toString() ?? null;

const transactionOf = (row: typeof sent.$inferSelect): StoredTransaction => ({
  id: row.id,
  purpose: row.purpose as OwnSwapPurpose,
  status: row.status as OwnTransactionStatus,
  amount: BigInt(row.amount),
  fee: BigInt(row.fee),
  before: units(row.beforeUnits),
  hash: row.hash,
  signed: row.signed,
  sentAt: row.sentAt,
  endedAt: row.endedAt,
});

/** What comes to us: the fee to the operator and the gas to its wallet, or both together to that wallet. */
function sharesOf({ gasKept, feeKept, keptTo, feeTo }: typeof runs.$inferSelect): {
  readonly keeps: { readonly amount: bigint; readonly to: string } | null;
  readonly repays: bigint;
} {
  const [gas, fee] = [BigInt(gasKept), BigInt(feeKept)];
  if (feeTo !== null) return { keeps: { amount: fee, to: feeTo }, repays: gas };
  return { keeps: keptTo === null ? null : { amount: gas + fee, to: keptTo }, repays: 0n };
}

export class PostgresOwnSwapStore implements OwnSwapStore {
  readonly #db: Database;
  #coins: { readonly at: number; readonly byAsset: ReadonlyMap<AssetId, SwapCoin> } | undefined;

  constructor(db: Database) {
    this.#db = db;
  }

  claim(limit: number): Promise<readonly OwnSwapRef[]> {
    return claimOwnSwaps(this.#db, limit, LEASE_SECONDS);
  }

  async read({ tenantId, swapId }: OwnSwapRef): Promise<StoredOwnSwap | undefined> {
    const found = await withTenant(this.#db, { tenantId }, async (tx) => {
      const [row] = await tx
        .select({ swap: depositSwaps, now: progressTable, run: runs })
        .from(depositSwaps)
        .innerJoin(progressTable, eq(progressTable.swapId, depositSwaps.id))
        .innerJoin(runs, eq(runs.swapId, depositSwaps.id))
        .where(eq(depositSwaps.id, swapId));
      const transactions = await tx.select().from(sent).where(eq(sent.swapId, swapId)).orderBy(asc(sent.id));
      return row && { ...row, transactions };
    });
    if (found === undefined) return undefined;
    const { swap, now, run, transactions } = found;
    const [sell, buy] = [swap.sellAsset as AssetId, swap.buyAsset as AssetId];
    const sellAmount = BigInt(swap.sellAmount);
    return {
      provider: swap.provider,
      sell,
      buy,
      sellAmount,
      expectedBuy: BigInt(swap.expectedBuy),
      minBuy: BigInt(swap.minBuy),
      seconds: swap.seconds,
      depositAddress: swap.depositAddress,
      recipient: swap.recipient,
      refundTo: swap.refundTo,
      known: {
        stage: now.stage as DepositSwapStage,
        received: units(now.received),
        refunded: units(now.refunded),
        delivered: units(now.delivered),
        depositTx: now.depositTx,
        payoutTx: now.payoutTx,
        refundTx: now.refundTx,
        trouble: now.trouble as DepositSwapTrouble | null,
      },
      run: {
        id: swap.id,
        chain: parseAssetId(sell).chainId,
        sell,
        buy,
        sellAmount,
        ...sharesOf(run),
        fromGasWallet: run.fromGasWallet,
        expiresAt: run.expiresAt,
        watchUntil: run.watchUntil,
        seenAt: now.seenAt,
        missedAt: run.missedAt,
        ignored: BigInt(run.ignored),
        transactions: transactions.map(transactionOf),
      },
      coin: await this.#coinOf(),
    };
  }

  async #coinOf(): Promise<(asset: AssetId) => DepositSwapCoin | undefined> {
    if (this.#coins === undefined || Date.now() - this.#coins.at > COINS_MS) {
      const catalogue = swapCoinCatalogue(await savedSwapCoins(this.#db));
      this.#coins = { at: Date.now(), byAsset: new Map(catalogue.map((coin) => [coin.asset, coin])) };
    }
    const { byAsset } = this.#coins;
    return (asset) => byAsset.get(asset);
  }

  async save(
    { tenantId, swapId }: OwnSwapRef,
    look: OwnSwapLook,
    alert: DepositSwapAlert | undefined,
    sending: NewTransaction | undefined,
  ): Promise<number | undefined> {
    const { progress, seenAt, changed, at, missedAt, ignored, nextStepAt } = look;
    const { received, refunded, delivered, ...rest } = progress;
    return withTenant(this.#db, { tenantId }, async (tx) => {
      // First: when another one is on its way it fails, and nothing of this look is kept.
      const [added] =
        sending === undefined
          ? []
          : await tx
              .insert(sent)
              .values({
                tenantId,
                swapId,
                purpose: sending.purpose,
                provider: sending.provider,
                amount: sending.amount.toString(),
                fee: sending.fee.toString(),
                beforeUnits: text(sending.before),
                hash: sending.hash,
                signed: sending.signed,
                sentAt: at,
              })
              .returning({ id: sent.id });
      await tx
        .update(progressTable)
        .set({
          ...rest,
          received: text(received),
          refunded: text(refunded),
          delivered: text(delivered),
          seenAt,
          readAt: at,
          ...(changed ? { changedAt: at } : {}),
        })
        .where(and(eq(progressTable.tenantId, tenantId), eq(progressTable.swapId, swapId)));
      await tx
        .update(runs)
        .set({ missedAt, ignored: ignored.toString(), nextStepAt })
        .where(and(eq(runs.tenantId, tenantId), eq(runs.swapId, swapId)));
      if (alert !== undefined) {
        const dedupKey = `deposit-swap:${swapId}:${alert.data.news}`;
        await raiseAlert(tx, alert, { dedupKey, cooldownSeconds: ONCE_SECONDS });
      }
      return added?.id;
    });
  }

  async ended(
    { tenantId, swapId }: OwnSwapRef,
    id: number,
    status: Exclude<OwnTransactionStatus, 'pending'>,
    at: Date,
  ): Promise<void> {
    await withTenant(this.#db, { tenantId }, (tx) =>
      tx
        .update(sent)
        .set({ status, endedAt: at })
        .where(and(eq(sent.id, id), eq(sent.swapId, swapId))),
    );
  }

  async later({ tenantId, swapId }: OwnSwapRef, at: Date): Promise<void> {
    await withTenant(this.#db, { tenantId }, (tx) =>
      tx.update(runs).set({ nextStepAt: at }).where(eq(runs.swapId, swapId)),
    );
  }

  async note({ tenantId, swapId }: OwnSwapRef, { step, reason, message }: OwnSwapHitch, at: Date): Promise<void> {
    const told = message.slice(0, MESSAGE_LENGTH);
    await withTenant(this.#db, { tenantId }, (tx) =>
      tx
        .insert(hitches)
        .values({ tenantId, swapId, step, reason, message: told, firstAt: at, lastAt: at })
        .onConflictDoUpdate({
          target: [hitches.swapId, hitches.step, hitches.reason],
          set: { message: told, times: sql`${hitches.times} + 1`, lastAt: at },
        }),
    );
  }
}
