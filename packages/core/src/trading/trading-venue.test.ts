import { describe, expect, it } from 'vitest';
import { HYPERLIQUID_DEPOSITS } from './hyperliquid.ts';
import { PACIFICA_DEPOSITS } from './pacifica.ts';
import { HYPERLIQUID_VENUE, PACIFICA_VENUE, TRADING_VENUES, venueAccount, venueDepositRoute } from './trading-venue.ts';

const EVM = '0xAbC0000000000000000000000000000000000001';
/** Solana's clock sysvar: nobody's wallet. */
const SOLANA = 'SysvarC1ock11111111111111111111111111111111';

describe('trading venues', () => {
  it('has one entry per venue, each with its own path', () => {
    expect(new Set(TRADING_VENUES.map((v) => v.venue)).size).toBe(TRADING_VENUES.length);
    expect(new Set(TRADING_VENUES.map((v) => v.slug)).size).toBe(TRADING_VENUES.length);
  });

  it('finds the account of a wallet at the address the venue uses', () => {
    const both = { evmAddress: EVM, solanaAddress: SOLANA };
    expect(venueAccount(HYPERLIQUID_VENUE, both)).toBe(EVM.toLowerCase());
    // Base58: another case is another address.
    expect(venueAccount(PACIFICA_VENUE, both)).toBe(SOLANA);
  });

  it('has no account for a wallet without that address', () => {
    expect(venueAccount(HYPERLIQUID_VENUE, { evmAddress: null, solanaAddress: SOLANA })).toBeNull();
    expect(venueAccount(PACIFICA_VENUE, { evmAddress: EVM, solanaAddress: null })).toBeNull();
  });

  it('gives the way to deposit only where there is one', () => {
    expect(venueDepositRoute(HYPERLIQUID_VENUE.venue, 'mainnet')).toBe(HYPERLIQUID_DEPOSITS.mainnet);
    expect(venueDepositRoute(PACIFICA_VENUE.venue, 'mainnet')).toBe(PACIFICA_DEPOSITS.mainnet);
    expect(venueDepositRoute(PACIFICA_VENUE.venue, 'testnet')).toBeUndefined();
  });
});
