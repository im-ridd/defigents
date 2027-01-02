import { SignerUnavailableError } from '../errors.ts';

/** The signer's side of the swaps through deposit addresses of ours (ADR 0063), as the API uses it. */

export interface OwnDepositsStatus {
  readonly phrase: 'none' | 'unconfirmed' | 'confirmed';
  readonly paused: boolean;
  /** Who sends gas to the addresses; null until the phrase is confirmed, and while the signer is locked. */
  readonly gasWallet: { readonly evm: string; readonly solana: string } | null;
  /** Dollars. */
  readonly limits: {
    readonly perSwap: string;
    readonly perDay: string;
    readonly gasPerDay: string;
    /** The tokens of the gas wallet that may be turned into gas. */
    readonly fundPerDay: string;
    readonly swappedToday: string;
    readonly gasToday: string;
    readonly fundedToday: string;
  };
}

/** What a swap may do, written once by the signer: nobody can change it after. */
export interface SwapTicketTerms {
  /** The id of the swap. */
  readonly id: string;
  readonly tenantId: string;
  readonly chain: string;
  readonly sellAsset: string;
  readonly buyAsset: string;
  /** Base units. */
  readonly sellAmount: string;
  readonly minBuy: string;
  readonly recipient: string;
  readonly refundTo: string;
  /** The most that may come to us once swapped, in basis points of what is sold, and where; null for nothing. */
  readonly feeBps: number;
  readonly feeTo: string | null;
  /** The same for the gas put forward, when it does not leave with the fee: only the signer knows where it goes. */
  readonly repayBps: number;
  readonly expiresAt: Date;
}

export interface DepositSwapSigner {
  depositsStatus(): Promise<OwnDepositsStatus>;
  /** A new deposit address for these terms; the same terms again give the same one. */
  openTicket(terms: SwapTicketTerms): Promise<string>;
  /** Shown once. Again, until it is confirmed. */
  createDepositPhrase(): Promise<{ phrase: string; confirmPositions: number[] }>;
  confirmDepositPhrase(answers: readonly { position: number; word: string }[]): Promise<boolean>;
  /** Nothing new is opened or swapped; what was sent still goes back. */
  pauseDeposits(): Promise<void>;
  resumeDeposits(): Promise<void>;
}

const off = (): Promise<never> =>
  Promise.reject(new SignerUnavailableError('The signer is not configured on this server'));

/** Without `SIGNER_URL` (development, tests). */
export const noDepositSwapSigner: DepositSwapSigner = {
  depositsStatus: off,
  openTicket: off,
  createDepositPhrase: off,
  confirmDepositPhrase: off,
  pauseDeposits: off,
  resumeDeposits: off,
};
