import { createHash } from 'node:crypto';
import type { AccountRents, TokenAccountProvider, UnsignedTransfer } from '@defigents/core';
import { base58 } from '@scure/base';
import { SOLANA_MAINNET, splToken } from './chain.ts';
import { PUBLIC_SOLANA_WALLET } from './test-wallet.ts';

const USDC = splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
/** An address nobody uses: its USDC account does not exist. */
const FRESH = base58.encode(createHash('sha256').update('defigents transfer fixtures').digest());

/** What the fixtures are recorded for: only simulated, never signed or sent. */
export const ACCOUNT_CASES = {
  held: { chain: SOLANA_MAINNET, asset: USDC, owner: PUBLIC_SOLANA_WALLET },
  missing: { chain: SOLANA_MAINNET, asset: USDC, owner: FRESH },
  opening: { chain: SOLANA_MAINNET, asset: USDC, owner: FRESH, payer: PUBLIC_SOLANA_WALLET },
  emptying: { chain: SOLANA_MAINNET, from: PUBLIC_SOLANA_WALLET, to: FRESH, amount: 1_000_000n },
} as const;

export interface AccountAnswers {
  readonly rents: AccountRents;
  readonly held: bigint;
  readonly missing: bigint;
  readonly opening: UnsignedTransfer;
  readonly emptying: UnsignedTransfer;
}

/** One after the other, as the node of the fixtures answers them. */
export async function runAccountCases(accounts: TokenAccountProvider): Promise<AccountAnswers> {
  const rents = await accounts.rents(SOLANA_MAINNET);
  const held = await accounts.openingCost(ACCOUNT_CASES.held);
  const missing = await accounts.openingCost(ACCOUNT_CASES.missing);
  const opening = await accounts.prepareOpening(ACCOUNT_CASES.opening);
  return { rents, held, missing, opening, emptying: await accounts.prepareEmptying(ACCOUNT_CASES.emptying) };
}
