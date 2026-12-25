/** Pacifica as the signer knows it (ADR 0050): constants, never from a request. */

export const PACIFICA = 'venue:pacifica';

/**
 * A deposit is a call to Pacifica's own program on Solana, which moves USDC from the wallet's token
 * account to the exchange's (its Python SDK, compared with deposits on the chain on 2026-12-25).
 */
export const PACIFICA_DEPOSIT = {
  program: 'PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH',
  centralState: '9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY',
  vault: '72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa',
  usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
} as const;

/** Deposits under 10 USDC are not credited (6 decimals). */
export const MIN_PACIFICA_DEPOSIT = 10_000_000n;

/** The smallest withdrawal the exchange processes, in USDC; it keeps 1 USDC of each. */
export const MIN_PACIFICA_WITHDRAWAL = '1';

/** How long a signed request may still be accepted: the exchange's own default, and the most allowed here. */
export const DEFAULT_WINDOW_MS = 30_000;
export const MAX_WINDOW_MS = 60_000;
