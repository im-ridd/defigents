import { base58 } from '@scure/base';
import { associatedTokenAccount, derivedAddress, programAddress, SPL_CLASSIC_PROGRAM } from '../../signing/solana.ts';

/** Imperial as the signer knows it (ADR 0057): constants, never from a request. */

export const IMPERIAL = 'venue:imperial';

/** Imperial's program on Solana that keeps the accounts (read from its transactions on 2026-12-26). */
export const IMPERIAL_PROGRAM = 'pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** Less would not even pay an order (6 decimals). */
export const MIN_IMPERIAL_DEPOSIT = 1_000_000n;

/** The first of a wallet's six sub-accounts: the only one used. */
const PROFILE = 0;

const seed = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A wallet's addresses on Imperial, all worked out from the wallet's own. */
export interface ImperialAccounts {
  wallet: string;
  /** Where the program keeps the wallet's trading key. */
  user: string;
  /** The bump of `user`, which the program wants to open the account. */
  userBump: number;
  profile: string;
  walletUsdc: string;
  profileUsdc: string;
}

export function imperialAccounts(wallet: string): ImperialAccounts {
  const owner = base58.decode(wallet);
  const user = derivedAddress([seed('user'), owner], IMPERIAL_PROGRAM);
  const profile = programAddress([seed('profile'), owner, Uint8Array.of(PROFILE)], IMPERIAL_PROGRAM);
  return {
    wallet,
    user: user.address,
    userBump: user.bump,
    profile,
    walletUsdc: associatedTokenAccount(wallet, USDC, SPL_CLASSIC_PROGRAM),
    profileUsdc: associatedTokenAccount(profile, USDC, SPL_CLASSIC_PROGRAM),
  };
}

/** How long a permission to send may last: as short as on the other venues. */
export const DEFAULT_WINDOW_MS = 30_000;
export const MAX_WINDOW_MS = 60_000;
