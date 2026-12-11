import type { ExtractionRequest } from '@defigents/core';

/** Inputs of the recorded fixtures, shared by the recording script and the tests. */

/** The curated channel chosen by the user (ADR 0037): public. */
export const FIXTURE_CHANNEL = 'tavernacacciatori';

/** A post written for the fixture, in the channel's style: no text of the channel is sent or kept. */
export const SAMPLE_POST: ExtractionRequest = {
  postedAt: new Date('2026-12-09T10:00:00Z'),
  knownProjects: ['Variational', 'Pacifica'],
  text: `🚀 Nuovo airdrop: Example Perp, perp DEX su Solana.
Hanno raccolto 12,5M$ da Fund Alpha e Beta Ventures. Costo basso.
Cosa fare:
- volume settimanale di almeno 1000$
- check-in giornaliero sulla dashboard
App: https://app.example-perp.xyz/ref?code=TAVERNA
Snapshot della Season 1 il 2027-01-15.`,
};

/**
 * DefiLlama ids recorded for the facts (public projects): a parent with a TVL series, one with only
 * funding rounds, and one with a token and hacks.
 */
export const FACTS_KNOWN = ['pacifica', 'variational', 'aave'] as const;
export const FACTS_UNKNOWN = 'not-a-defigents-protocol';
/** CoinGecko ids recorded for the prices: two known, one not. */
export const QUOTE_IDS = ['aave', 'hyperliquid', 'not-a-defigents-coin'] as const;

/**
 * A Pacifica account from the venue's public leaderboard (privacy mode off), recorded for the
 * venue's fixtures, and an address with no account: Solana's System Program.
 */
export const VENUE_ACCOUNT = 'CYaM6djsbfQCL9d7zqwqKuThktWaHCzDTD7KnWgs6Est';
export const VENUE_UNKNOWN = '11111111111111111111111111111111';

/**
 * Imperial (A10): a wallet from the public season leaderboard, named there (not anonymous), recorded
 * for the points fixtures; the address with none is the System Program, as for the venue.
 */
export const POINTS_ACCOUNT = 'GhhFqLoqgtJHj9WAJz7KwiZCnAPoQdCou5jCvWoAyTcj';
export const POINTS_UNKNOWN = VENUE_UNKNOWN;

/**
 * Merkl (A6): a famous public address with rewards waiting (vitalik.eth), an address with none, and
 * the networks asked for both.
 */
export const REWARDS_ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
export const REWARDS_UNKNOWN = '0x1111111111111111111111111111111111111111';
export const REWARDS_CHAINS = [1, 8453, 42161] as const;
