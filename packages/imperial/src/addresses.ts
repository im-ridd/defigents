import { IMPERIAL_DEPOSITS, parseAssetId, VenueRefusedError } from '@defigents/core';
import { associatedTokenAccount, derivedAddress, programAddress, TOKEN_PROGRAMS } from '@defigents/solana';
import { base58 } from '@scure/base';

/**
 * A wallet's addresses on Imperial (ADR 0057), all worked out from the wallet's own: its account, the
 * first of its six sub-accounts (the only one used) and where that one keeps its USDC.
 */

const route = IMPERIAL_DEPOSITS.mainnet;
if (route === undefined) throw new TypeError('Imperial has a mainnet');

export const PROGRAM = route.bridge;
export const USDC = parseAssetId(route.asset).assetReference;
export const LEAST_DEPOSIT = route.minimum;
export const [TOKEN_PROGRAM] = TOKEN_PROGRAMS;
/** The only sub-account used. */
export const PROFILE_INDEX = 0;

const seed = (text: string): Uint8Array => new TextEncoder().encode(text);

export interface ImperialAddresses {
  /** Where the program keeps the wallet's trading key; it exists from the first deposit. */
  readonly user: string;
  /** The bump of `user`: the program wants it to open the account. */
  readonly userBump: number;
  readonly profile: string;
  readonly walletUsdc: string;
  readonly profileUsdc: string;
}

export function addressesOf(wallet: string): ImperialAddresses {
  const owner = publicKey(wallet);
  const user = derivedAddress([seed('user'), owner], PROGRAM);
  const profile = programAddress([seed('profile'), owner, Uint8Array.of(PROFILE_INDEX)], PROGRAM);
  return {
    user: user.address,
    userBump: user.bump,
    profile,
    walletUsdc: associatedTokenAccount(wallet, USDC, TOKEN_PROGRAM),
    profileUsdc: associatedTokenAccount(profile, USDC, TOKEN_PROGRAM),
  };
}

/** The 32 bytes of an address. */
export function publicKey(address: string): Uint8Array {
  const bytes = base58.decode(address);
  if (bytes.length !== 32) throw new VenueRefusedError('unsupported', 'not a Solana address');
  return bytes;
}
