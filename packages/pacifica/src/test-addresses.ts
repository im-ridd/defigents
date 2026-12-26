/**
 * Public accounts used by the fixtures: one from the venue's public leaderboard (privacy mode off),
 * the same the airdrop adapters recorded, with open positions; and Solana's System Program, which
 * has no account on the venue. Never a user's wallet.
 */
export const PUBLIC_ACCOUNT = 'CYaM6djsbfQCL9d7zqwqKuThktWaHCzDTD7KnWgs6Est';
/** The day before the first deposit of `PUBLIC_ACCOUNT` (2025-12-19): its deposits are read from here. */
export const DEPOSITS_SINCE = new Date('2025-12-19T00:00:00Z');
export const NO_ACCOUNT = '11111111111111111111111111111111';
/**
 * Another account of the public leaderboard: it sends orders with ids of its own, takes profits and
 * stops with them, and had stops that triggered. For the engine's readings (Agents 8-4).
 */
export const TRADING_ACCOUNT = '8poDMAhP6fnQPuJ7g1qZ6xJcK7d83pzo2iMoAmQgzyS2';
/** Another of the public leaderboard, with a trailing stop of the venue's that closed its position (ADR 0058). */
export const TRAILING_ACCOUNT = '9GN1GztuBJWWRC1q39P4fFtiN341ZbqC5FNXkL1MAxUh';

/**
 * A withdrawal nobody signed, for an address without an account: the signature is made up, so the
 * venue refuses it. Posted once to have the venue's own refusal in the fixtures.
 */
export const UNSIGNED_WITHDRAWAL = {
  account: NO_ACCOUNT,
  action: { type: 'withdraw', data: { amount: '1' } },
  nonce: 1_798_200_000_000,
  signature: '1'.repeat(64),
  expiresAfter: 1_798_200_030_000,
};
