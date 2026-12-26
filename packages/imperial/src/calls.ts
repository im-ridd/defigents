import {
  IMPERIAL,
  VenueRefusedError,
  type ChainId,
  type SolanaInstruction,
  type SwapCall,
  type VenueCalls,
  type VenueMoveRequest,
  type VenueNetwork,
} from '@defigents/core';
import { ASSOCIATED_TOKEN_PROGRAM, SYSTEM_PROGRAM, type AccountMeta } from '@defigents/solana';
import { addressesOf, LEAST_DEPOSIT, PROFILE_INDEX, PROGRAM, publicKey, TOKEN_PROGRAM, USDC } from './addresses.ts';
import type { ImperialChain } from './chain.ts';

/**
 * What a wallet does on Imperial with its own transactions (ADR 0057): USDC in, USDC out, and the key
 * that may trade for it. Read from transactions of Imperial's own site on 2026-12-26. Only data: the
 * signer writes the same ones again and signs nothing else.
 */

/** First byte of each instruction of Imperial's program. */
const OPEN_ACCOUNT = 0x02;
const WITHDRAW = 0x0d;
const SET_TRADING_KEY = 0x22;
/** The associated token program's "create, unless it is there". */
const CREATE_IF_MISSING = 1;
const TOKEN_TRANSFER = 3;

const read = (address: string): AccountMeta => ({ address, signer: false, writable: false });
const write = (address: string): AccountMeta => ({ address, signer: false, writable: true });
const signs = (address: string): AccountMeta => ({ address, signer: true, writable: true });

const instruction = (program: string, accounts: readonly AccountMeta[], data: Uint8Array): SolanaInstruction => ({
  program,
  accounts,
  data: Buffer.from(data).toString('base64'),
});

function u64(value: bigint): Uint8Array {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

const callOf = (instructions: readonly SolanaInstruction[]): SwapCall => ({
  family: 'solana',
  instructions,
  lookupTables: [],
  staticAccounts: [],
});

export class ImperialCalls implements VenueCalls {
  readonly venue: ChainId = IMPERIAL;
  readonly network: VenueNetwork = 'mainnet';
  readonly #chain: ImperialChain;

  constructor(chain: ImperialChain) {
    this.#chain = chain;
  }

  async call(account: string, move: VenueMoveRequest): Promise<SwapCall> {
    switch (move.kind) {
      case 'deposit':
        return this.#deposit(account, move.amount);
      case 'withdraw':
        return this.#withdraw(account, move.amount);
      case 'trading-key':
        return this.#tradingKey(account, move.address);
    }
  }

  /** A transfer to the wallet's USDC account there; the first one opens the account before it. */
  async #deposit(wallet: string, amount: bigint): Promise<SwapCall> {
    if (amount < LEAST_DEPOSIT) throw new VenueRefusedError('unsupported', 'the deposit is under the minimum');
    const { user, userBump, profile, walletUsdc, profileUsdc } = addressesOf(wallet);
    const known = await this.#chain.user(wallet);
    const open = instruction(
      PROGRAM,
      [write(user), signs(wallet), signs(wallet), read(SYSTEM_PROGRAM)],
      Uint8Array.of(OPEN_ACCOUNT, ...u64(BigInt(userBump))),
    );
    const createTokenAccount = instruction(
      ASSOCIATED_TOKEN_PROGRAM,
      [signs(wallet), write(profileUsdc), read(profile), read(USDC), read(SYSTEM_PROGRAM), read(TOKEN_PROGRAM)],
      Uint8Array.of(CREATE_IF_MISSING),
    );
    const transfer = instruction(
      TOKEN_PROGRAM,
      [write(walletUsdc), write(profileUsdc), { address: wallet, signer: true, writable: false }],
      Uint8Array.of(TOKEN_TRANSFER, ...u64(amount)),
    );
    return callOf([...(known === null ? [open] : []), createTokenAccount, transfer]);
  }

  async #withdraw(wallet: string, amount: bigint): Promise<SwapCall> {
    if (amount <= 0n || amount > (await this.#chain.cash(wallet))) {
      throw new VenueRefusedError('rejected', 'the account holds less free USDC than that');
    }
    const { user, profile, walletUsdc, profileUsdc } = addressesOf(wallet);
    return callOf([
      instruction(
        PROGRAM,
        [
          write(profile),
          read(user),
          signs(wallet),
          write(profileUsdc),
          write(walletUsdc),
          read(USDC),
          read(TOKEN_PROGRAM),
        ],
        Uint8Array.of(WITHDRAW, ...u64(BigInt(PROFILE_INDEX)), ...u64(amount)),
      ),
    ]);
  }

  async #tradingKey(wallet: string, address: string | null): Promise<SwapCall> {
    if ((await this.#chain.user(wallet)) === null) {
      throw new VenueRefusedError('rejected', 'Imperial opens the account with the first deposit: deposit first');
    }
    const key = address === null ? new Uint8Array(32) : publicKey(address);
    return callOf([
      instruction(PROGRAM, [write(addressesOf(wallet).user), signs(wallet)], Uint8Array.of(SET_TRADING_KEY, ...key)),
    ]);
  }
}
