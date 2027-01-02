import { randomInt } from 'node:crypto';
import type {
  OwnSwapReferralsResponse,
  RecordSwapReferralPaymentBody,
  SwapReferralBookResponse,
  SwapReferralSwapsResponse,
} from '@defigents/api-contract';
import {
  addDecimals,
  decimal,
  DEPOSIT_SWAP_COINS,
  subtractDecimals,
  type DecimalString,
  type DepositSwapCoin,
} from '@defigents/core';
import type { AuditEvent } from '@defigents/db';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { InvalidWalletError, NotFoundError, ReferralPaymentRefusedError } from '../errors.ts';
import { canReceive } from './addresses.ts';
import type { SwapReferralRepository } from './swap-referral-repository.ts';

/**
 * Who brings people to Swap gets a part of our fee (docs/piani/fase-swap-3.md, S-3e). An account book: it moves no
 * money, the operator pays by hand. Anybody has a link, which counts once the operator approves it; the book itself is
 * for the platform's own account alone.
 */

export interface SwapReferralDeps {
  readonly repository: Pick<SwapReferralRepository, keyof SwapReferralRepository>;
  /** The coins of the Swap page: nobody can be paid at the contract of one. */
  readonly coins: () => Promise<readonly Pick<DepositSwapCoin, 'asset'>[]>;
  /** The workspaces an account owns. */
  readonly ownWorkspaces: (userId: string) => Promise<readonly string[]>;
  /** The same for the platform's own account; undefined for anybody else. */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

const ZERO = decimal('0');
/** Without the letters and figures that are easily taken for one another. */
const CODE_LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';
const CODE_LENGTH = 8;
const CODE_TRIES = 5;

const { usdcArbitrum, usdcSolana } = DEPOSIT_SWAP_COINS;

const newCode = (): string =>
  Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');

const still = (owed: string, paid: string): DecimalString => subtractDecimals(decimal(owed), decimal(paid));

export class SwapReferralService {
  readonly #deps: SwapReferralDeps;
  readonly #now: () => Date;

  constructor(deps: SwapReferralDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #operator(session: SessionContext, reauth = false): Promise<readonly string[]> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    if (workspaces === undefined) throw new NotFoundError('Not found');
    if (reauth) requireRecentReauth(session, this.#deps.policy, this.#now());
    return workspaces;
  }

  async own(session: SessionContext): Promise<OwnSwapReferralsResponse> {
    const mine = await this.#deps.repository.own(session.userId);
    const paid = mine.payments.reduce((sum, { usd }) => addDecimals(sum, decimal(usd)), ZERO);
    return {
      link: mine.referrer,
      swaps: mine.swaps,
      owedUsd: decimal(mine.owedUsd),
      paidUsd: paid,
      dueUsd: still(mine.owedUsd, paid),
      payments: mine.payments.map(({ usd, paidAt, ...payment }) => ({
        ...payment,
        usd: decimal(usd),
        paidAt: paidAt.toISOString(),
      })),
    };
  }

  /** Makes the link the first time; afterwards it only changes where they are paid. */
  async saveAddress(session: SessionContext, payoutAddress: string): Promise<OwnSwapReferralsResponse> {
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const workspaces = await this.#deps.ownWorkspaces(session.userId);
    const coins = await this.#deps.coins();
    if (![usdcArbitrum, usdcSolana].some(({ asset }) => canReceive(asset, payoutAddress, coins))) {
      throw new InvalidWalletError('Use an address of an EVM network (0x…) or of Solana');
    }
    await this.#saveWithNewCode(session.userId, payoutAddress);
    await this.#deps.audit(session.userId, workspaces, { action: 'swap_referral.address', data: { payoutAddress } });
    return this.own(session);
  }

  /** The code is used only the first time; one that somebody has already is drawn again. */
  async #saveWithNewCode(userId: string, payoutAddress: string): Promise<void> {
    for (let left = CODE_TRIES; left > 0; left -= 1) {
      if (await this.#deps.repository.save(userId, newCode(), payoutAddress)) return;
    }
    throw new Error('no free code for a referral link');
  }

  /** From the next swaps on. Turning a link down only takes risk away, so it asks for no passkey. */
  async decide(session: SessionContext, personId: string, approved: boolean): Promise<SwapReferralBookResponse> {
    const workspaces = await this.#operator(session, approved);
    if (!(await this.#deps.repository.decide(session.userId, personId, approved))) {
      throw new NotFoundError('Person not found');
    }
    const action = approved ? 'swap_referral.approved' : 'swap_referral.refused';
    await this.#deps.audit(session.userId, workspaces, { action, target: personId });
    return this.book(session);
  }

  async book(session: SessionContext): Promise<SwapReferralBookResponse> {
    await this.#operator(session);
    const { repository } = this.#deps;
    const [lines, shareBps] = await Promise.all([repository.book(session.userId), repository.shareBps()]);
    return {
      shareBps,
      people: lines.map((line) => ({
        id: line.referrerId,
        name: line.name,
        code: line.code,
        payoutAddress: line.payoutAddress,
        status: line.status,
        swaps: line.swaps,
        owedUsd: decimal(line.owedUsd),
        paidUsd: decimal(line.paidUsd),
        dueUsd: still(line.owedUsd, line.paidUsd),
        lastPaidAt: line.lastPaidAt?.toISOString() ?? null,
      })),
    };
  }

  async swapsOf(session: SessionContext, personId: string): Promise<SwapReferralSwapsResponse> {
    await this.#operator(session);
    const swaps = await this.#deps.repository.swapsOf(session.userId, personId);
    return {
      swaps: swaps.map(({ swapId, bookedAt, keptUsd, shareBps, owedUsd }) => ({
        id: swapId,
        bookedAt: bookedAt.toISOString(),
        keptUsd: decimal(keptUsd),
        shareBps,
        owedUsd: decimal(owedUsd),
      })),
    };
  }

  /** Writes down what the operator paid by hand: never more than what is owed, and each transaction once. */
  async recordPayment(
    session: SessionContext,
    personId: string,
    { usd, address, transaction }: RecordSwapReferralPaymentBody,
  ): Promise<SwapReferralBookResponse> {
    const workspaces = await this.#operator(session, true);
    const outcome = await this.#deps.repository.recordPayment(session.userId, {
      referrerId: personId,
      usd,
      address,
      transaction,
    });
    if (outcome === 'unknown') throw new NotFoundError('Person not found');
    if (outcome === 'over') throw new ReferralPaymentRefusedError('This is more than what they are still owed');
    if (outcome === 'already') throw new ReferralPaymentRefusedError('This transaction is already in the book');
    const event = { action: 'swap_referral.paid', target: personId, data: { usd, address, transaction } };
    await this.#deps.audit(session.userId, workspaces, event);
    return this.book(session);
  }

  /** Of the next swaps: the ones already in the book keep the share they were written with. */
  async chooseShare(session: SessionContext, shareBps: number): Promise<SwapReferralBookResponse> {
    const workspaces = await this.#operator(session, true);
    if (!(await this.#deps.repository.chooseShare(session.userId, shareBps))) throw new NotFoundError('Not found');
    await this.#deps.audit(session.userId, workspaces, { action: 'swap_referral.share_chosen', data: { shareBps } });
    return this.book(session);
  }
}
