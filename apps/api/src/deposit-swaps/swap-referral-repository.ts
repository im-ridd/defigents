import {
  chooseSwapReferralShare,
  decideSwapReferrer,
  ownSwapReferrals,
  recordSwapReferralPayment,
  saveSwapReferrer,
  swapReferralBook,
  swapReferralBookSwaps,
  swapReferralShare,
  withUser,
  type Database,
  type OwnReferrals,
  type RecordedPayment,
  type ReferralBookLine,
  type ReferralBookSwap,
  type ReferralPayment,
} from '@defigents/db';

/** The account book of who brings people to Swap. The database decides who may read and write each part of it. */
export class SwapReferralRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  shareBps(): Promise<number> {
    return swapReferralShare(this.#db);
  }

  own(userId: string): Promise<OwnReferrals> {
    return withUser(this.#db, userId, ownSwapReferrals);
  }

  /** False when another person has that code. */
  save(userId: string, code: string, payoutAddress: string): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => saveSwapReferrer(tx, { userId, code, payoutAddress }));
  }

  /** False when nobody has that link, or the user is not the platform's own account. */
  decide(userId: string, referrerId: string, approved: boolean): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => decideSwapReferrer(tx, referrerId, approved));
  }

  book(userId: string): Promise<ReferralBookLine[]> {
    return withUser(this.#db, userId, swapReferralBook);
  }

  swapsOf(userId: string, referrerId: string): Promise<ReferralBookSwap[]> {
    return withUser(this.#db, userId, (tx) => swapReferralBookSwaps(tx, referrerId));
  }

  recordPayment(userId: string, payment: ReferralPayment): Promise<RecordedPayment> {
    return withUser(this.#db, userId, (tx) => recordSwapReferralPayment(tx, payment));
  }

  /** False when the user is not the platform's own account. */
  chooseShare(userId: string, shareBps: number): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => chooseSwapReferralShare(tx, shareBps));
  }
}
