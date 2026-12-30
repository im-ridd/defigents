import { desc, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import type { DepositSwapRef } from './deposit-swaps.ts';
import {
  swapReferralEarnings,
  swapReferralPayments,
  swapReferrals,
  swapReferralShares,
  swapReferrers,
} from './schema/index.ts';

/** The account book of who brings people to Swap (docs/piani/fase-swap-3.md, S-3e). Dollars are decimals, as text. */
type Executor = Database | Transaction;

/** `already`: they came through a link before. `swapped`: they had swapped before coming. */
export type AcceptedReferral = 'accepted' | 'already' | 'own' | 'swapped' | 'unknown';
/** `already`: that transaction is in the book. `over`: more than what is owed. */
export type RecordedPayment = 'recorded' | 'already' | 'over' | 'unknown';

/** What one person who invites sees of their own. */
export interface OwnReferrals {
  /** Null until they ask for their link. */
  readonly referrer: { readonly code: string; readonly payoutAddress: string } | null;
  /** Whether they came through somebody's link. */
  readonly invited: boolean;
  readonly swaps: number;
  readonly owedUsd: string;
  readonly payments: readonly {
    readonly usd: string;
    readonly address: string;
    readonly transaction: string;
    readonly paidAt: Date;
  }[];
}

export interface ReferralBookLine {
  readonly referrerId: string;
  readonly name: string;
  readonly code: string;
  readonly payoutAddress: string;
  readonly people: number;
  readonly swaps: number;
  readonly owedUsd: string;
  readonly paidUsd: string;
  readonly lastPaidAt: Date | null;
}

export interface ReferralBookSwap {
  readonly swapId: string;
  readonly bookedAt: Date;
  readonly keptUsd: string;
  readonly shareBps: number;
  readonly owedUsd: string;
}

/** The part of our fee that goes to who invites, in basis points. */
export async function swapReferralShare(db: Executor): Promise<number> {
  const [last] = await db
    .select({ shareBps: swapReferralShares.shareBps })
    .from(swapReferralShares)
    .orderBy(desc(swapReferralShares.id))
    .limit(1);
  // The migration writes the first one.
  if (last === undefined) throw new Error('no share for who invites');
  return last.shareBps;
}

/** Inside `withUser`: only their own rows come back. */
export async function ownSwapReferrals(tx: Transaction): Promise<OwnReferrals> {
  const [referrer] = await tx
    .select({ code: swapReferrers.code, payoutAddress: swapReferrers.payoutAddress })
    .from(swapReferrers);
  const invited = await tx.select({ at: swapReferrals.linkedAt }).from(swapReferrals);
  const [earned] = await tx
    .select({
      swaps: sql<number>`count(${swapReferralEarnings.id})::integer`,
      owedUsd: sql<string>`coalesce(sum(${swapReferralEarnings.owedUsd}), 0)::text`,
    })
    .from(swapReferralEarnings);
  const { usd, address, transaction, paidAt, id } = swapReferralPayments;
  const payments = await tx.select({ usd, address, transaction, paidAt }).from(swapReferralPayments).orderBy(desc(id));
  return {
    referrer: referrer ?? null,
    invited: invited.length > 0,
    swaps: earned?.swaps ?? 0,
    owedUsd: earned?.owedUsd ?? '0',
    payments,
  };
}

/** Inside `withUser`. The code of somebody who has one already stays. False when another person has that code. */
export async function saveSwapReferrer(
  tx: Transaction,
  { userId, code, payoutAddress }: { readonly userId: string; readonly code: string; readonly payoutAddress: string },
): Promise<boolean> {
  const changed = await tx
    .update(swapReferrers)
    .set({ payoutAddress })
    .where(eq(swapReferrers.userId, userId))
    .returning({ userId: swapReferrers.userId });
  if (changed.length > 0) return true;
  const added = await tx
    .insert(swapReferrers)
    .values({ userId, code, payoutAddress })
    .onConflictDoNothing()
    .returning({ userId: swapReferrers.userId });
  return added.length > 0;
}

/** Inside `withUser`: they came through the link with this code. */
export async function acceptSwapReferral(tx: Transaction, code: string): Promise<AcceptedReferral> {
  const result = await tx.execute<{ outcome: AcceptedReferral }>(
    sql`SELECT app.accept_swap_referral(${code}) AS outcome`,
  );
  return result.rows[0]?.outcome ?? 'unknown';
}

/** Delivered swaps of who came through a link, not in the book yet; the oldest first. */
export async function swapReferralsDue(db: Executor, limit: number): Promise<DepositSwapRef[]> {
  const result = await db.execute<{ tenant_id: string; swap_id: string }>(
    sql`SELECT tenant_id, swap_id FROM app.swap_referrals_due(${limit})`,
  );
  return result.rows.map((row) => ({ tenantId: row.tenant_id, swapId: row.swap_id }));
}

/** Writes one in the book, with the dollars that stayed with us; false when it is there, or does not belong in it. */
export async function bookSwapReferral(db: Executor, swapId: string, keptUsd: string): Promise<boolean> {
  const result = await db.execute<{ booked: boolean }>(
    sql`SELECT app.book_swap_referral(${swapId}, ${keptUsd}::numeric) AS booked`,
  );
  return result.rows[0]?.booked ?? false;
}

/** Inside `withUser`; empty when the user is not the platform's own account. */
export async function swapReferralBook(tx: Transaction): Promise<ReferralBookLine[]> {
  const result = await tx.execute<{
    referrer_id: string;
    name: string;
    code: string;
    payout_address: string;
    people: number;
    swaps: number;
    owed_usd: string;
    paid_usd: string;
    last_paid_at: string | Date | null;
  }>(sql`SELECT * FROM app.swap_referral_book()`);
  return result.rows.map((row) => ({
    referrerId: row.referrer_id,
    name: row.name,
    code: row.code,
    payoutAddress: row.payout_address,
    people: row.people,
    swaps: row.swaps,
    owedUsd: row.owed_usd,
    paidUsd: row.paid_usd,
    lastPaidAt: row.last_paid_at === null ? null : new Date(row.last_paid_at),
  }));
}

/** Inside `withUser`; empty when the user is not the platform's own account. */
export async function swapReferralBookSwaps(tx: Transaction, referrerId: string): Promise<ReferralBookSwap[]> {
  const result = await tx.execute<{
    swap_id: string;
    booked_at: string | Date;
    kept_usd: string;
    share_bps: number;
    owed_usd: string;
  }>(sql`SELECT * FROM app.swap_referral_book_swaps(${referrerId})`);
  return result.rows.map((row) => ({
    swapId: row.swap_id,
    bookedAt: new Date(row.booked_at),
    keptUsd: row.kept_usd,
    shareBps: row.share_bps,
    owedUsd: row.owed_usd,
  }));
}

export interface ReferralPayment {
  readonly referrerId: string;
  readonly usd: string;
  readonly address: string;
  readonly transaction: string;
}

/** Inside `withUser`; `unknown` also when the user is not the platform's own account. */
export async function recordSwapReferralPayment(tx: Transaction, payment: ReferralPayment): Promise<RecordedPayment> {
  const { referrerId, usd, address, transaction } = payment;
  const result = await tx.execute<{ outcome: RecordedPayment }>(
    sql`SELECT app.record_swap_referral_payment(${referrerId}, ${usd}::numeric, ${address}, ${transaction}) AS outcome`,
  );
  return result.rows[0]?.outcome ?? 'unknown';
}

/** Inside `withUser`; false when the user is not the platform's own account. */
export async function chooseSwapReferralShare(tx: Transaction, shareBps: number): Promise<boolean> {
  const result = await tx.execute<{ chosen: boolean }>(
    sql`SELECT app.choose_swap_referral_share(${shareBps}) AS chosen`,
  );
  return result.rows[0]?.chosen ?? false;
}
