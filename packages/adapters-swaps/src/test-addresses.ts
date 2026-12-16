/**
 * Public addresses the fixtures are built for. Building a swap needs no funds: the routes only write
 * the address as sender and receiver. Never a user's wallet.
 */

/** The taker of the EVM fixtures: a public address already used in the execution spike (Agents 3-2). */
export const EVM_TAKER = '0x52908400098527886e0f7030069857d2e4169ee7';
/** The taker of the Solana fixtures: Raydium's AMM authority, a well-known program address. */
export const SOLANA_TAKER = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
/** Public token addresses of the fixtures' pairs. */
export const ARBITRUM_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
export const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** Addresses no route knows: the fixtures' "no route" answers. */
export const UNKNOWN_EVM_TOKEN = '0x1111111111111111111111111111111111111111';
export const UNKNOWN_SOLANA_MINT = '11111111111111111111111111111112';
