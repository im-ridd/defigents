import { ProviderError } from '@defigents/providers';
import type { SolanaAccounts } from '@defigents/solana';
import { base58 } from '@scure/base';
import { addressesOf, PROGRAM, TOKEN_PROGRAM } from './addresses.ts';

/**
 * What only the chain says of a wallet's account on Imperial (ADR 0057): the USDC that is free, and
 * the key that may sign in for the wallet.
 */

/** In the account Imperial's program keeps for the wallet: 32 bytes, all zero without a key. */
const TRADING_KEY_AT = 80;
/** In a token account: its amount. */
const AMOUNT_AT = 64;

export interface ImperialUser {
  /** Null while no key may sign in. */
  readonly tradingKey: string | null;
}

export class ImperialChain {
  readonly #accounts: SolanaAccounts;

  constructor(accounts: SolanaAccounts) {
    this.#accounts = accounts;
  }

  /** Null before the first deposit, which creates the account. */
  async user(wallet: string): Promise<ImperialUser | null> {
    const [data] = await this.#accounts.read(PROGRAM, [addressesOf(wallet).user]);
    if (data === undefined) return null;
    const key = data.slice(TRADING_KEY_AT, TRADING_KEY_AT + 32);
    if (key.length !== 32) throw this.#invalid('user account');
    return { tradingKey: key.every((byte) => byte === 0) ? null : base58.encode(key) };
  }

  /** USDC not in use, in base units: what can be withdrawn or opens a position. */
  async cash(wallet: string): Promise<bigint> {
    const [data] = await this.#accounts.read(TOKEN_PROGRAM, [addressesOf(wallet).profileUsdc]);
    if (data === undefined) return 0n;
    if (data.length < AMOUNT_AT + 8) throw this.#invalid('token account');
    return Buffer.from(data).readBigUInt64LE(AMOUNT_AT);
  }

  #invalid(what: string): ProviderError {
    return new ProviderError(this.#accounts.service, 'invalid-response', `invalid ${what} of Imperial`);
  }
}
